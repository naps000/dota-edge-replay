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
  for (const mat of root.listMaterials()) {
    if (!HQ) mat.setNormalTexture(null);
    mat.setEmissiveTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null)
      .setEmissiveFactor([0, 0, 0]).setMetallicFactor(0).setRoughnessFactor(1);
    for (const ext of mat.listExtensions()) mat.setExtension(ext.extensionName, null);
  }
  root.listExtensionsUsed().forEach(e => { if (e.extensionName !== 'EXT_meshopt_compression') e.dispose(); });

  await base.transform(prune(), dedup(), weld());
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
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 80, slots: /^(?!normalTexture$)/ })]
      : [textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: 72 })]),
    prune(), dedup(), unpartition(),
    reorder({ encoder: MeshoptEncoder }),
    quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12, quantizeWeight: 8 }),
    prune(), dedup(),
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
