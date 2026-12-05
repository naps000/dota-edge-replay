// Build the real map relief and its props for the desktop 3D view, from the game's own map, and (with a Blob prefix) publish them to
// Vercel Blob (never to this repository: the art is Valve's).
// Source: maps/dota.vpk as glTF, from the public Sqls1/dota2-maps dataset on Hugging Face (Source 2 Viewer / ValveResourceFormat exports,
// kept up to date with the game). The glTF is in metres, y up; a game point (x, y, z) sits at glTF (y, z, x) * 0.0254.
// Writes into <outdir>:
//   height.bin.gz   the ground height (game units, int16 little-endian, gzipped) every 32 units, from the map's own terrain mesh (the top surface
//                   in each cell), rows from min_y; the size and origin are in index.json
//   tiles/<c>_<r>.glbz the map's props in 2048-unit squares (cliff walls, ramps and stairs, rocks, walls, statues, shrubs, camps,
//                   fountains, outposts, watchers, lotus pools, shops, twin gates ...), merged by material, simplified, quantized and
//                   meshopt-compressed, gzipped, in scene coordinates (game units / 100, y up, -y forward); materials carry only a texture name
//   tex/<name>.webp  the base colour of each material
//   index.json      grid, water height, tiles with their bounds and triangle counts
// Usage: node build_map_3d.mjs <dota.glb path or URL> <outdir> [blob prefix]   (the prefix needs BLOB_READ_WRITE_TOKEN)
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { createRequire } from "node:module";
const require = createRequire(path.resolve("mobile/scripts/package.json"));
const { NodeIO, Document } = require("@gltf-transform/core");
const { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } = require("@gltf-transform/extensions");
const { quantize, reorder } = require("@gltf-transform/functions");
const { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } = require("meshoptimizer");
const sharp = require("sharp");
await MeshoptSimplifier.ready; MeshoptSimplifier.useExperimentalFeatures = true; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const [src, out, prefix] = process.argv.slice(2);
if (!src || !out) { console.error("usage: build_map_3d.mjs <dota.glb|url> <outdir> [blob prefix]"); process.exit(2); }
let file = src;
if (/^https?:/.test(src)) {
  file = path.join(os.tmpdir(), "dota_map.glb");
  if (!fs.existsSync(file)) { const r = await fetch(src); if (!r.ok) { console.error("download failed", r.status); process.exit(1); } fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); }
}
fs.mkdirSync(path.join(out, "tiles"), { recursive: true }); fs.mkdirSync(path.join(out, "tex"), { recursive: true });
const doc = await io.read(file), root = doc.getRoot();
const IN = 1 / 0.0254;
// ---- which mesh is what ----
const TERRAIN = /^(mod_|black$)/, WATER = /^(water_generic|water_flow|riverflow)/;
// the viewer draws its own trees, towers, barracks and ancients; leave out animated (skinned) models, effects, wildlife and decals
const SKIP = /_inspector|stump_model|tree_pine|tree_oak_0|dire_tree0|tree_bamboo|tree_cine|wildlife|vapors|_tower|tower0|barracks|ancient|npc_dota_fort|candles|gift|particle|effects|_fx|halloffame|aegis|present_|divine_sentinel|dire_river_statue\.unnamed|waterfall_0|lily_pads_edge|grass_clump/;
// flat ground clutter the top-down picture already shows (flowers, petals, pebbles, decals)
const FLAT = /^(flowers_|petals_|mushrooms_|dead_fish|lily_flower|clay_pots_broken|water_edges|path_border|ground_edge|wagon_path|blood)/;
const BIG = /cliff|stairs|stone_block|ramp|stone_wall|base_wall|radiant_wall|fountain|outpost|statue|xp_shrine|team_portal/;
const KEEP = +(process.env.KEEP || 0.25), KEEP_BIG = +(process.env.KEEP_BIG || 0.4), ERR = +(process.env.ERR || 0.004), TINT = +(process.env.TINT || 1);
const G = { minX: -10240, minY: -10752, edge: 32, w: 640, h: 656 };
const hf = new Float32Array(G.w * G.h).fill(-1e9);
const waterY = [];
const tiles = new Map();   // "c_r" -> Map(material -> {pos:[], nor:[], uv:[], idx:[]})
const mats = new Map();    // name -> {tex image, alpha, cutoff, ds, col, big}
const v = [0, 0, 0], tmp = [0, 0, 0];
const xf = (m, x, y, z) => { v[0] = m[0] * x + m[4] * y + m[8] * z + m[12]; v[1] = m[1] * x + m[5] * y + m[9] * z + m[13]; v[2] = m[2] * x + m[6] * y + m[10] * z + m[14]; return v; };
const nf = (m, x, y, z) => { tmp[0] = m[0] * x + m[4] * y + m[8] * z; tmp[1] = m[1] * x + m[5] * y + m[9] * z; tmp[2] = m[2] * x + m[6] * y + m[10] * z; const l = Math.hypot(...tmp) || 1; tmp[0] /= l; tmp[1] /= l; tmp[2] /= l; return tmp; };
// leaf clumps that belong to a cuttable tree: the viewer draws those trees itself (and takes them away when they are cut), so they are left out
const TREES = JSON.parse(fs.readFileSync(new URL("../../web/public/maps/7.42/world.json", import.meta.url), "utf8")).trees, treeAt = new Map();
for (let i = 0; i < TREES.length; i += 2) { const k = `${Math.floor(TREES[i] / 128)},${Math.floor(TREES[i + 1] / 128)}`; if (!treeAt.has(k)) treeAt.set(k, []); treeAt.get(k).push(TREES[i], TREES[i + 1]); }
const nearTree = (x, y) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = treeAt.get(`${Math.floor(x / 128) + a},${Math.floor(y / 128) + b}`); if (l) for (let i = 0; i < l.length; i += 2) if (Math.hypot(l[i] - x, l[i + 1] - y) < 100) return true; } return false; };
let leavesCut = 0; const leafObjs = [];
const WALK = /ramp_(ext|int)|temple_stairs00/, walk = new Float32Array(G.w * G.h).fill(-1e9);
function raster(ax, ay, az, bx, by, bz, cx, cy, cz) { rasterTo(hf, ax, ay, az, bx, by, bz, cx, cy, cz); }
function rasterTo(hf, ax, ay, az, bx, by, bz, cx, cy, cz) {   // game units; keeps the highest surface in each cell
  const x0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - G.minX) / G.edge)), x1 = Math.min(G.w - 1, Math.floor((Math.max(ax, bx, cx) - G.minX) / G.edge));
  const y0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - G.minY) / G.edge)), y1 = Math.min(G.h - 1, Math.floor((Math.max(ay, by, cy) - G.minY) / G.edge));
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-6) return;
  for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
    const px = G.minX + (i + 0.5) * G.edge, py = G.minY + (j + 0.5) * G.edge;
    const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d, l3 = 1 - l1 - l2;
    if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue;
    const z = l1 * az + l2 * bz + l3 * cz, k = j * G.w + i; if (z > hf[k]) hf[k] = z;
  }
}
let nProps = 0, nTerr = 0; const dbgObjs = [];
for (const node of root.listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const name = node.getName(), m = node.getWorldMatrix(), world = /^n0_lr0_c\d+_s_|agg_merge/.test(name);
  for (const p of mesh.listPrimitives()) {
    const mat = p.getMaterial(), mn = (mat?.getName() || "none") + (mat ? "#" + mat.getBaseColorFactor().slice(0, 3).map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("") : ""), P = p.getAttribute("POSITION"), I = p.getIndices();
    if (!P || p.getMode() !== 4) continue;
    const pa = P.getArray(), ia = I ? I.getArray() : null, nv = P.getCount(), get = (i, o) => { const e = P.getElement(i, o); return e; };
    if (world) {
      if (/overlay/.test(name)) continue;
      if (WATER.test(mn.split("#")[0])) { for (let i = 0; i < nv; i += 7) { const e = P.getElement(i, []); waterY.push(xf(m, e[0], e[1], e[2])[1] * IN); } continue; }
      if (!TERRAIN.test(mn.split("#")[0])) continue;
      const gp = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) { const e = P.getElement(i, []); xf(m, e[0], e[1], e[2]); gp[i * 3] = v[2] * IN; gp[i * 3 + 1] = v[0] * IN; gp[i * 3 + 2] = v[1] * IN; }
      const n = ia ? ia.length : nv;
      for (let t = 0; t < n; t += 3) { const a = (ia ? ia[t] : t) * 3, b = (ia ? ia[t + 1] : t + 1) * 3, c = (ia ? ia[t + 2] : t + 2) * 3; raster(gp[a], gp[a + 1], gp[a + 2], gp[b], gp[b + 1], gp[b + 2], gp[c], gp[c + 1], gp[c + 2]); }
      nTerr++; continue;
    }
    // ramps and stairs are walked on: their top goes into a second height layer, taken where it is only a little above the ground
    if (WALK.test(name) && !/wall/.test(name)) {
      const gp = []; for (let i = 0; i < nv; i++) { const e = P.getElement(i, []); xf(m, e[0], e[1], e[2]); gp.push([v[2] * IN, v[0] * IN, v[1] * IN]); }
      const n = ia ? ia.length : nv; for (let t = 0; t < n; t += 3) { const a = gp[ia ? ia[t] : t], b = gp[ia ? ia[t + 1] : t + 1], c = gp[ia ? ia[t + 2] : t + 2]; rasterTo(walk, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
    }
    if (SKIP.test(name) || p.getAttribute("JOINTS_0") || FLAT.test(mn.split("#")[0]) || mat?.getAlphaMode() === "BLEND") continue;
    const N = p.getAttribute("NORMAL"), UV = p.getAttribute("TEXCOORD_0");
    // the whole object goes to the square its middle is in
    let sx = 0, sy = 0;
    const sp = new Float32Array(nv * 3), sn = new Float32Array(nv * 3), su = new Float32Array(nv * 2);
    for (let i = 0; i < nv; i++) {
      const e = P.getElement(i, []); xf(m, e[0], e[1], e[2]);
      const gx = v[2] * IN, gy = v[0] * IN, gz = v[1] * IN; sx += gx; sy += gy;
      sp[i * 3] = gx / 100; sp[i * 3 + 1] = gz / 100; sp[i * 3 + 2] = -gy / 100;
      if (N) { const q = N.getElement(i, []); nf(m, q[0], q[1], q[2]); sn[i * 3] = tmp[2]; sn[i * 3 + 1] = tmp[1]; sn[i * 3 + 2] = -tmp[0]; } else sn[i * 3 + 1] = 1;
      if (UV) { const q = UV.getElement(i, []); su[i * 2] = q[0]; su[i * 2 + 1] = q[1]; }
    }
    // a mirrored instance turns its triangles inside out
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (/tree_oak_leaves|tree_gnarly/.test(name) && nearTree(sx / nv, sy / nv)) { leavesCut++; continue; }
    const tc = Math.floor((sx / nv - G.minX) / 2048), tr = Math.floor((sy / nv - G.minY) / 2048), key = `${tc}_${tr}`;
    if (!tiles.has(key)) tiles.set(key, new Map());
    const T = tiles.get(key); if (!T.has(mn)) T.set(mn, { pos: [], nor: [], uv: [], idx: [], nv: 0 });
    const B = T.get(mn), base = B.nv;
    B.pos.push(sp); B.nor.push(sn); B.uv.push(su); B.nv += nv; if (process.env.DEBUG) dbgObjs.push([name, sp]);
    const n = ia ? ia.length : nv, ix = new Uint32Array(n);
    for (let t = 0; t < n; t += 3) { const a = ia ? ia[t] : t, b = ia ? ia[t + 1] : t + 1, c = ia ? ia[t + 2] : t + 2; ix[t] = base + a; if (det < 0) { ix[t + 1] = base + c; ix[t + 2] = base + b; } else { ix[t + 1] = base + b; ix[t + 2] = base + c; } }
    if (/tree_oak_leaves/.test(name)) leafObjs.push([B, B.idx.length, sp]);
    B.idx.push(ix);
    if (!mats.has(mn)) {
      const tx = mat?.getBaseColorTexture();
      // the export keeps each placed prop's own tint as a material of the same name with its own colour (the rock textures are pale
      // grey and get their colour from it); the viewer applies it the way the game does; TINT > 1 brightens it in sRGB, for trying things out
      const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
      const f = mat ? mat.getBaseColorFactor().slice(0, 3) : [1, 1, 1];
      const col = tx && TINT !== 1 ? f.map((c) => lin(Math.min(1, srgb(c) * TINT))) : f;
      mats.set(mn, { img: tx ? tx.getImage() : null, alpha: mat?.getAlphaMode() || "OPAQUE", cutoff: mat?.getAlphaCutoff() ?? 0.5, ds: !!mat?.getDoubleSided(), col, big: BIG.test(name) });
    } else if (BIG.test(name)) mats.get(mn).big = true;
    nProps++;
  }
}
console.log("leaf clumps left to the viewer's trees", leavesCut); console.log("terrain primitives", nTerr, "prop primitives", nProps, "materials", mats.size, "tiles", tiles.size);
// ---- heights: fill the cells no terrain triangle covered from their neighbours ----
if (process.env.DEBUG) fs.writeFileSync(path.join(out, "cover.bin"), Buffer.from(Uint8Array.from(hf, (h) => (h > -1e8 ? 1 : 0))));
for (let pass = 0; pass < 64; pass++) {
  let left = 0; const nx = hf.slice();
  for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) { const k = j * G.w + i; if (hf[k] > -1e8) continue; let s = 0, c = 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= G.w || b >= G.h) continue; const h = hf[b * G.w + a]; if (h > -1e8) { s += h; c++; } }
    if (c) nx[k] = s / c; else left++; }
  hf.set(nx); if (!left) break;
}
let lifted = 0; for (let k = 0; k < hf.length; k++) { const d = walk[k] - hf[k]; if (d > 0 && d < 64) { hf[k] = walk[k]; lifted++; } }
console.log("cells lifted onto ramps and stairs", lifted);
// leaf clumps left hanging in the air: their trunk is one of the trees left out above (or the viewer's own), so they go too
{ const H = (x, y) => { const i = Math.max(0, Math.min(G.w - 1, Math.floor((x - G.minX) / G.edge))), j = Math.max(0, Math.min(G.h - 1, Math.floor((y - G.minY) / G.edge))); return hf[j * G.w + i]; };
  let hung = 0; for (const [B, slot, sp] of leafObjs) { let gap = 1e9; for (let i = 0; i < sp.length; i += 3) gap = Math.min(gap, sp[i + 1] * 100 - H(sp[i] * 100, -sp[i + 2] * 100)); if (gap > 24) { B.idx[slot] = new Uint32Array(0); hung++; } }
  console.log("hanging leaf clumps left out", hung); }
// DEBUG: props whose lowest point is well above the ground everywhere under them (floating) or whose top is below it (buried)
if (process.env.DEBUG) { const H = (x, y) => { const i = Math.max(0, Math.min(G.w - 1, Math.floor((x - G.minX) / G.edge))), j = Math.max(0, Math.min(G.h - 1, Math.floor((y - G.minY) / G.edge))); return hf[j * G.w + i]; };
  const bad = []; for (const [nm, sp] of dbgObjs) { let gap = 1e9, top = -1e9, cx = 0, cy = 0; const n = sp.length / 3;
    for (let i = 0; i < n; i++) { const x = sp[i * 3] * 100, y = -sp[i * 3 + 2] * 100, z = sp[i * 3 + 1] * 100; gap = Math.min(gap, z - H(x, y)); top = Math.max(top, z - H(x, y)); cx += x / n; cy += y / n; }
    if (gap > 24 || top < -8) bad.push(`${gap > 24 ? "FLOAT" : "BURIED"} ${gap.toFixed(0)} ${top.toFixed(0)} ${nm} @ ${cx.toFixed(0)},${cy.toFixed(0)}`); }
  console.log("suspect props", bad.length); console.log(bad.slice(0, 400).join("\n")); }
const h16 = new Int16Array(G.w * G.h); for (let k = 0; k < hf.length; k++) h16[k] = Math.round(hf[k] > -1e8 ? hf[k] : 0);
fs.writeFileSync(path.join(out, "height.bin.gz"), zlib.gzipSync(Buffer.from(h16.buffer), { level: 9 }));
waterY.sort((a, b) => a - b); const water = waterY.length ? waterY[waterY.length >> 1] : 0;
// ---- textures ----
const texOf = new Map(); let texBytes = 0;
for (const [mn, M] of mats) {
  if (!M.img) continue; const fn = mn.split("#")[0].replace(/[^a-z0-9_]+/gi, "_").toLowerCase() + ".webp", size = M.big ? 512 : 256;
  if (fs.existsSync(path.join(out, "tex", fn)) && [...texOf.values()].includes(fn)) { texOf.set(mn, fn); continue; }
  try { const b = await sharp(Buffer.from(M.img)).resize(size, size, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80, alphaQuality: 90 }).toBuffer();
    fs.writeFileSync(path.join(out, "tex", fn), b); texOf.set(mn, fn); texBytes += b.length; } catch (e) { console.log("texture failed", mn, e.message); }
}
// ---- tiles: merge, simplify, write ----
const cat = (arrs, C) => { let n = 0; for (const a of arrs) n += a.length; const o = new C(n); let k = 0; for (const a of arrs) { o.set(a, k); k += a.length; } return o; };
const index = { grid: G, water, tiles: [] }, perMat = new Map(); let triIn = 0, triOut = 0, tileBytes = 0;
for (const [key, T] of tiles) {
  const d = new Document(), buf = d.createBuffer(), sc = d.createScene(), mesh = d.createMesh(key); sc.addChild(d.createNode(key).setMesh(mesh));
  let tris = 0; const bb = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
  for (const [mn, B] of T) {
    const pos = cat(B.pos, Float32Array), nor = cat(B.nor, Float32Array), uv = cat(B.uv, Float32Array); let idx = cat(B.idx, Uint32Array); if (!idx.length) continue;
    const M = mats.get(mn), card = M.alpha !== "OPAQUE"; triIn += idx.length / 3;
    // cards (leaves, shrubs) fall apart when simplified; solid props keep about a quarter of their triangles, within about 8 game units
    // cliffs and walls keep more (and weigh their normals) so their silhouettes and shading stay round rather than faceted
    const keep = M.big ? KEEP_BIG : KEEP;
    if (!card && idx.length > 300 && keep < 1) {   // texture seams are open edges here: keep them in place so no triangle stretches across the atlas
      const at = new Float32Array(pos.length / 3 * 5); for (let i = 0; i < pos.length / 3; i++) { at[i * 5] = uv[i * 2]; at[i * 5 + 1] = uv[i * 2 + 1]; at.set(nor.subarray(i * 3, i * 3 + 3), i * 5 + 2); }
      const [r] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, at, 5, [1, 1, 0.5, 0.5, 0.5], null, Math.max(60, Math.floor(idx.length * keep / 3) * 3), ERR, ["LockBorder"]); if (r.length >= 3) idx = r; }
    // drop vertices no triangle uses
    const used = new Int32Array(pos.length / 3).fill(-1); let nvo = 0; for (const i of idx) if (used[i] < 0) used[i] = nvo++;
    const p2 = new Float32Array(nvo * 3), n2 = new Float32Array(nvo * 3), u2 = new Float32Array(nvo * 2);
    for (let i = 0; i < used.length; i++) { const o = used[i]; if (o < 0) continue; p2.set(pos.subarray(i * 3, i * 3 + 3), o * 3); n2.set(nor.subarray(i * 3, i * 3 + 3), o * 3); u2.set(uv.subarray(i * 2, i * 2 + 2), o * 2); }
    const i2 = nvo < 65536 ? new Uint16Array(idx.length) : new Uint32Array(idx.length); for (let k = 0; k < idx.length; k++) i2[k] = used[idx[k]];
    for (let i = 0; i < nvo; i++) for (let a = 0; a < 3; a++) { const q = p2[i * 3 + a]; if (q < bb[a]) bb[a] = q; if (q > bb[a + 3]) bb[a + 3] = q; }
    tris += i2.length / 3; perMat.set(mn, (perMat.get(mn) || 0) + i2.length / 3);
    const mat = d.createMaterial(mn).setDoubleSided(M.ds || card).setAlphaMode(M.alpha).setAlphaCutoff(M.cutoff).setBaseColorFactor([...M.col, 1]).setRoughnessFactor(1).setMetallicFactor(0);
    mat.setExtras({ tex: texOf.get(mn) || null });
    mesh.addPrimitive(d.createPrimitive().setMaterial(mat).setIndices(d.createAccessor().setType("SCALAR").setArray(i2).setBuffer(buf))
      .setAttribute("POSITION", d.createAccessor().setType("VEC3").setArray(p2).setBuffer(buf))
      .setAttribute("NORMAL", d.createAccessor().setType("VEC3").setArray(n2).setBuffer(buf))
      .setAttribute("TEXCOORD_0", d.createAccessor().setType("VEC2").setArray(u2).setBuffer(buf)));
  }
  if (!tris) continue; triOut += tris;
  await d.transform(reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 16, quantizeNormal: 8, quantizeTexcoord: 12 }));
  d.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const glb = zlib.gzipSync(await io.writeBinary(d), { level: 9 });
  fs.writeFileSync(path.join(out, "tiles", key + ".glbz"), glb); tileBytes += glb.length;
  index.tiles.push({ k: key, tris, bytes: glb.length, b: bb.map((x) => +x.toFixed(2)) });
}
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(index));
if (process.env.DEBUG) console.log([...perMat].sort((a, b) => b[1] - a[1]).slice(0, 70).map(([k, n]) => `${n} ${k} ${mats.get(k).alpha}`).join("\n"));
console.log(`water at ${water.toFixed(0)}; props ${triIn} -> ${triOut} triangles in ${tiles.size} tiles, ${(tileBytes / 1e6).toFixed(2)} MB; ${texOf.size} textures ${(texBytes / 1e6).toFixed(2)} MB; heights ${(zlib.gzipSync(Buffer.from(h16.buffer)).length / 1e6).toFixed(2)} MB gzipped`);
if (prefix) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error("BLOB_READ_WRITE_TOKEN is not set"); process.exit(2); }
  const { put } = await import("@vercel/blob");
  const up = (key, body, type) => put(prefix + key, body, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: type, cacheControlMaxAge: 31536000 });
  const files = [["index.json", "application/json"], ["height.bin.gz", "application/octet-stream"], ...fs.readdirSync(path.join(out, "tex")).map((f) => [`tex/${f}`, "image/webp"]), ...fs.readdirSync(path.join(out, "tiles")).map((f) => [`tiles/${f}`, "application/octet-stream"])];
  for (let i = 0; i < files.length; i += 8) await Promise.all(files.slice(i, i + 8).map(([f, t]) => up(f, fs.readFileSync(path.join(out, f)), t)));
  console.log("uploaded", files.length, "files to", prefix);
}
