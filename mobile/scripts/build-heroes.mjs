// Turn the VRF-exported hero glTFs (Sqls1/dota2-models on Hugging Face) into tiny mobile models:
// base body + default item parts on one skeleton, 5 animations, ~3k triangles, 256px WebP colour only,
// quantized + meshopt-compressed.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { mergeDocuments, prune, dedup, weld, simplify, resample, quantize, textureCompress, unpartition, reorder } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

await MeshoptSimplifier.ready; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const SRC = process.argv[2], OUT = process.argv[3];
const TRI_TARGET = +(process.env.TRIS || 3000);
const TEX = +(process.env.TEX || 256);
const FPS = +(process.env.FPS || 15);
// HQ=1 is the desktop build (models/v2): it keeps the normal map and the tangents it needs, and the colour and normal maps stay sharper
const HQ = process.env.HQ === '1';
// MASKS=1 (with HQ=1; the models/v3 set) also keeps what the game's hero shader reads, packed small for the viewer's Dota-style shading:
//   occlusion slot      = RGB (specular intensity, rim intensity, self-illumination)        from the game's Masks2.R, Masks2.G, Masks1.A
//   metal/rough slot    = RGB (metalness, specular exponent, which diffuse-warp row)        from Masks1.B, Masks2.A, Masks1.G
//   material extras.dota = the diffuse-warp ramp (two rows), the fresnel-warp ramp and the material's specular/rim numbers
// The viewer takes those textures out of the occlusion/metal slots before three.js can use them for anything else.
const MASKS = HQ && process.env.MASKS === '1';
const MASK_TEX = +(process.env.MASK_TEX || 256);
async function rgba(t) { const { data, info } = await sharp(Buffer.from(t.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height }; }
async function sized(t, w, h) { const { data } = await sharp(Buffer.from(t.getImage())).ensureAlpha().resize(w, h, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true }); return data; }
function rampRow(img, v, n) { const y = Math.min(img.h - 1, Math.max(0, Math.round(v * (img.h - 1)))), out = [];
  for (let i = 0; i < n; i++) { const x = Math.round(i / (n - 1) * (img.w - 1)), o = (y * img.w + x) * 4; out.push(img.data[o], img.data[o + 1], img.data[o + 2]); } return out; }
async function packMasks(doc, mat) {
  const v = mat.getExtras()?.vmat; if (!v?.TextureParams) return false;
  const byName = new Map(); for (const t of doc.getRoot().listTextures()) byName.set(t.getName() || t.getURI(), t);
  const tp = v.TextureParams, I = v.IntParams || {}, F = v.FloatParams || {}, V = v.VectorParams || {};
  const m1 = byName.get(tp.g_tMasks1), m2 = byName.get(tp.g_tMasks2), dw = byName.get(tp.g_tDiffuseWarp), fw = byName.get(tp.g_tFresnelWarp);
  const dota = { exp: F.g_flSpecularExponent ?? 16, spec: F.g_flSpecularScale ?? 1, rim: F.g_flRimLightScale ?? 1,
    specCol: (V.g_vSpecularColor || [1, 1, 1]).slice(0, 3), rimCol: (V.g_vRimLightColor || [1, 1, 1]).slice(0, 3), sel: I.g_bDiffuseWarpMaskSelectsWarpTopOrBottom ? 1 : 0 };
  if (I.F_DIFFUSE_WARP && dw) { const img = await rgba(dw); dota.warp = [rampRow(img, 0, 16), rampRow(img, 1, 16)]; }
  if (fw) { const img = await rgba(fw); dota.fres = rampRow(img, 0.5, 32); }
  if (m1 || m2) {
    const src = m2 || m1, md = await sharp(Buffer.from(src.getImage())).metadata(); const w = Math.min(MASK_TEX, md.width), h = Math.min(MASK_TEX, md.height);
    const a = m1 ? await sized(m1, w, h) : null, b = m2 ? await sized(m2, w, h) : null, n = w * h;
    const pa = Buffer.alloc(n * 3), pb = Buffer.alloc(n * 3); let tint = 0;
    for (let i = 0; i < n; i++) {
      pa[i * 3] = b ? b[i * 4] : 0; pa[i * 3 + 1] = b ? b[i * 4 + 1] : 0; pa[i * 3 + 2] = a ? a[i * 4 + 3] : 0;
      pb[i * 3] = a ? a[i * 4 + 2] : 0; pb[i * 3 + 1] = b ? b[i * 4 + 3] : 0; pb[i * 3 + 2] = a ? a[i * 4 + 1] : 0; tint += b ? b[i * 4 + 2] : 0;
    }
    dota.tint = +(tint / n / 255).toFixed(2); dota.masks = 1;
    const enc = async (buf) => new Uint8Array(await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
    mat.setOcclusionTexture(doc.createTexture(mat.getName() + '_dota_a').setImage(await enc(pa)).setMimeType('image/png'));
    mat.setMetallicRoughnessTexture(doc.createTexture(mat.getName() + '_dota_b').setImage(await enc(pb)).setMimeType('image/png'));
  }
  mat.setExtras({ dota }); return true;
}
const parts = JSON.parse(fs.readFileSync(path.join(SRC, 'parts.json'), 'utf8'));
const only = process.argv.slice(4);
fs.mkdirSync(OUT, { recursive: true });

// activity -> output clip name; first match wins
const WANT = [
  ['idle', ['ACT_DOTA_IDLE']],
  ['run', ['ACT_DOTA_RUN']],
  ['attack', ['ACT_DOTA_ATTACK']],
  ['cast', ['ACT_DOTA_CAST_ABILITY_1', 'ACT_DOTA_CAST_ABILITY_2', 'ACT_DOTA_CAST_ABILITY_3']],
  ['die', ['ACT_DOTA_DIE']],
  // one cast per ability slot where the model has it (these come after 'cast': a clip shared with it is stored once,
  // under the numbered name, and the viewer falls back from 'cast' to the first numbered one)
  ...[1, 2, 3, 4, 5, 6].map((n) => ['cast' + n, ['ACT_DOTA_CAST_ABILITY_' + n]]),
];
function pickClips(seqs, animNames, hero) {
  const have = new Set(animNames);
  const out = {};
  for (const [clip, acts] of WANT) {
    let best = null, bestScore = 1e9;
    for (const [name, s] of Object.entries(seqs)) {
      if (!have.has(name) || !s.activities) continue;
      const a = s.activities;
      const hit = acts.includes(a[0]) || (clip === 'cast' && /^ACT_DOTA_CAST/.test(a[0]) && !/STATUE/.test(a[0]));
      if (!hit) continue;
      // fewer modifiers = plainer default animation; avoid persona/arcana/ward variants
      let score = a.length * 10 + (acts.includes(a[0]) ? acts.indexOf(a[0]) : 5) * 100;
      if (/arcana|persona|screeauk|ward_|_alt|immortal|@|dplus|taunt|loadout/.test(name)) score += 50;
      if (score < bestScore) { best = name; bestScore = score; }
    }
    if (best) out[best] = clip;
  }
  // A few heroes name their spell animations their own way (ACT_DOTA_UNDYING_DECAY, ACT_DOTA_OVERRIDE_ABILITY_1,
  // "@abil1_rocket_barrage" with no activity at all). When none of the standard cast activities matched, take the
  // plainest of those so the hero still has a cast.
  if (!Object.values(out).some((c) => c.startsWith('cast'))) {
    const H = (hero || '').toUpperCase();
    const cand = Object.entries(seqs).filter(([name, s]) => have.has(name) && !out[name] && !/statue|loadout|taunt|injured|arcana|persona/i.test(name)
      && ((s.activities && (/OVERRIDE_ABILITY/.test(s.activities[0]) || (H && s.activities[0].includes('_' + H + '_')))) || /abil\d|_cast/i.test(name)))
      .sort((x, y) => (x[1].activities?.length ?? 1) - (y[1].activities?.length ?? 1) || x[0].length - y[0].length);
    if (cand.length) out[cand[0][0]] = 'cast';
  }
  return out;
}

function tris(doc) {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return t;
}

// keep every n-th keyframe (plus the last) so clips play at ~FPS
function thinKeys(doc) {
  for (const anim of doc.getRoot().listAnimations()) {
    for (const s of anim.listSamplers()) {
      const inp = s.getInput(), outp = s.getOutput();
      const n = inp.getCount();
      if (n < 4) continue;
      const times = inp.getArray();
      const dur = times[n - 1] - times[0];
      const step = Math.max(1, Math.round((n - 1) / Math.max(1, dur * FPS)));
      if (step <= 1) continue;
      const keep = [];
      for (let i = 0; i < n; i += step) keep.push(i);
      if (keep[keep.length - 1] !== n - 1) keep.push(n - 1);
      const es = outp.getElementSize();
      const src = outp.getArray();
      const ni = new Float32Array(keep.length), no = new Float32Array(keep.length * es);
      keep.forEach((k, j) => { ni[j] = times[k]; for (let c = 0; c < es; c++) no[j * es + c] = src[k * es + c]; });
      // samplers may share accessors; give each sampler fresh ones
      s.setInput(doc.createAccessor().setType('SCALAR').setArray(ni).setBuffer(inp.getBuffer()));
      s.setOutput(doc.createAccessor().setType(outp.getType()).setArray(no).setBuffer(outp.getBuffer()));
    }
  }
}

const report = {};
for (const [hero, list] of Object.entries(parts)) {
  if (only.length && !only.includes(hero)) continue;
  const base = await io.read(path.join(SRC, hero, list[0] + '.glb'));
  const root = base.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  // joint lookup on the base skeleton
  const baseJoints = new Map();
  for (const sk of root.listSkins()) for (const j of sk.listJoints()) baseJoints.set(j.getName(), j);
  for (const n of root.listNodes()) if (!baseJoints.has(n.getName())) baseJoints.set(n.getName(), n);

  for (const p of list.slice(1)) {
    const partDoc = await io.read(path.join(SRC, hero, p + '.glb'));
    partDoc.getRoot().listAnimations().forEach(a => { a.listChannels().forEach(c => c.dispose()); a.listSamplers().forEach(x => x.dispose()); a.dispose(); });
    const map = mergeDocuments(base, partDoc);
    const partScenes = partDoc.getRoot().listScenes().map(s => map.get(s));
    for (const ps of partScenes) {
      // bones that only the part has (cloth, straps): hang them under the matching base bone
      const graftQ = [];
      ps.traverse(node => {
        if (baseJoints.has(node.getName()) && !node.getMesh()) {
          for (const c of node.listChildren()) if (!baseJoints.has(c.getName()) && !c.getMesh()) graftQ.push([baseJoints.get(node.getName()), c]);
        }
      });
      for (const [bp, c] of graftQ) { bp.addChild(c); }
      // move skinned mesh nodes into the base scene and rebind them to the base joints
      ps.traverse(node => {
        const mesh = node.getMesh();
        if (!mesh) return;
        const skin = node.getSkin();
        if (skin) {
          const js = skin.listJoints();
          let missing = 0;
          js.forEach(j => {
            const bj = baseJoints.get(j.getName());
            if (bj) { skin.removeJoint(j); } else missing++;
          });
          // rebuild in original order
          const names = js.map(j => j.getName());
          names.forEach((nm, i) => skin.addJoint(baseJoints.get(nm) || js[i]));
          if (missing) console.warn(hero, p, 'joints missing on base:', missing);
          skin.setSkeleton(null);
        }
        const copy = base.createNode(node.getName()).setMesh(mesh);
        if (skin) copy.setSkin(skin);
        scene.addChild(copy);
      });
      ps.dispose();
    }
  }
  // clean scene list
  root.listScenes().forEach(s => { if (s !== scene) s.dispose(); });
  root.setDefaultScene(scene);

  // animations
  const seqs = JSON.parse(fs.readFileSync(path.join(SRC, hero, list[0] + '.sequences.json'), 'utf8'));
  const chosen = pickClips(seqs, root.listAnimations().map(a => a.getName()), hero);
  for (const a of root.listAnimations()) {
    if (chosen[a.getName()]) a.setName(chosen[a.getName()]); else { a.listChannels().forEach(c => c.dispose()); a.listSamplers().forEach(x => x.dispose()); a.dispose(); }
  }
  // drop morph targets, tangents, extra maps
  for (const m of root.listMeshes()) {
    m.setWeights([]);
    for (const prim of m.listPrimitives()) {
      prim.listTargets().forEach(t => { prim.removeTarget(t); t.dispose(); });
      (HQ ? ['TEXCOORD_1', 'COLOR_0'] : ['TANGENT', 'TEXCOORD_1', 'COLOR_0']).forEach(a => prim.getAttribute(a) && prim.setAttribute(a, null));
    }
  }
  if (MASKS) for (const mat of root.listMaterials()) await packMasks(base, mat);
  for (const mat of root.listMaterials()) {
    if (!HQ) mat.setNormalTexture(null);
    if (!MASKS || !mat.getExtras()?.dota?.masks) mat.setOcclusionTexture(null).setMetallicRoughnessTexture(null);
    if (!MASKS) mat.setExtras({});
    mat.setEmissiveTexture(null)
      .setEmissiveFactor([0, 0, 0]).setMetallicFactor(0).setRoughnessFactor(1);
    for (const ext of mat.listExtensions()) mat.setExtension(ext.extensionName, null);
  }
  root.listExtensionsUsed().forEach(e => { if (e.extensionName !== 'EXT_meshopt_compression') e.dispose(); });

  await base.transform(prune({ keepSolidTextures: MASKS }), dedup(), weld());
  const before = tris(base);
  const ratio = Math.min(1, TRI_TARGET / before);
  if (ratio < 1) await base.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.02, lockBorder: false }));
  // tiny parts can survive simplify; do a second, harder pass if still over
  if (tris(base) > TRI_TARGET * 1.2) await base.transform(simplify({ simplifier: MeshoptSimplifier, ratio: TRI_TARGET / tris(base), error: 0.05 }));
  thinKeys(base);
  // the game's normal maps carry an empty alpha channel; WebP throws away the colour under fully transparent pixels, so drop it first
  if (HQ) for (const t of new Set(root.listMaterials().map((m) => m.getNormalTexture()).filter(Boolean))) {
    t.setImage(new Uint8Array(await sharp(Buffer.from(t.getImage())).removeAlpha().png().toBuffer())).setMimeType('image/png');
  }
  await base.transform(
    resample({ tolerance: 2e-3 }),
    ...(HQ ? [textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 90, slots: /^normalTexture$/ }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [MASK_TEX, MASK_TEX], quality: 85, slots: /^(occlusionTexture|metallicRoughnessTexture)$/ }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 80, slots: /^(?!normalTexture$|occlusionTexture$|metallicRoughnessTexture$)/ })]
      : [textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 72 })]),
    prune({ keepSolidTextures: MASKS }), dedup(), unpartition(),
    reorder({ encoder: MeshoptEncoder }),
    quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12, quantizeWeight: 8 }),
    prune({ keepSolidTextures: MASKS }), dedup(),
  );
  base.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const outFile = path.join(OUT, hero + '.glb');
  await io.write(outFile, base);
  const size = fs.statSync(outFile).size;
  report[hero] = { bytes: size, tris_before: before, tris: tris(base), clips: Object.values(chosen), parts: list.length };
  console.log(hero, JSON.stringify(report[hero]));
}
// named after the first model and how many there were: a name made of every hero is longer than a file name may be
fs.writeFileSync(path.join(OUT, 'report.' + (only.length ? only[0] + '-' + only.length : 'all') + '.json'), JSON.stringify(report, null, 1));
