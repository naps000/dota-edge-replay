// Build the sharper desktop ground for the 3D view and publish it to Vercel Blob (never to this repository: the art is Valve's).
// Source: the "stumps" full-size top-down render of one map file from sikleq/Oldgrowth's releases (about 10000 x 10400, 2 game
// units per pixel, every tree replaced by its stump so the ground under the 3D trees shows). It covers the same world rectangle as
// web/public/maps/7.42/map.webp (checked: stretched to a square it lines up with that picture), so the calibration in maps.ts holds.
// Writes <prefix>hd4096.webp (the whole map, 4096 square) and <prefix>t/<row>_<col>.webp (the map at 8192 square in 16 x 16 tiles
// of 512, row 0 at the top). Needs BLOB_READ_WRITE_TOKEN. Usage: node build_map_tiles.mjs <release tag> <blob prefix>
//   e.g. node build_map_tiles.mjs map-7.42a-v2 maps/7.42a-v2/
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { put } from "@vercel/blob";
const require = createRequire(path.resolve("mobile/scripts/package.json"));
const sharp = require("sharp");
const [tag, prefix] = process.argv.slice(2);
if (!tag || !prefix) { console.error("usage: build_map_tiles.mjs <release tag> <blob prefix>"); process.exit(2); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error("BLOB_READ_WRITE_TOKEN is not set"); process.exit(2); }
const name = `map_${tag.replace(/^map-/, "")}_stumps_full.webp`, src = path.join(os.tmpdir(), name);
if (!fs.existsSync(src)) {
  const r = await fetch(`https://github.com/sikleq/Oldgrowth/releases/download/${tag}/${name}`);
  if (!r.ok) { console.error("download failed", r.status); process.exit(1); }
  fs.writeFileSync(src, Buffer.from(await r.arrayBuffer()));
}
const up = (key, body) => put(prefix + key, body, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: "image/webp", cacheControlMaxAge: 31536000 });
let bytes = 0, base = "";
const hd = await sharp(src, { limitInputPixels: false }).resize(4096, 4096, { fit: "fill", kernel: "lanczos3" }).webp({ quality: 86, effort: 6 }).toBuffer();
base = (await up("hd4096.webp", hd)).url.replace(/hd4096\.webp$/, ""); bytes += hd.length;
const big = await sharp(src, { limitInputPixels: false }).resize(8192, 8192, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
const jobs = [];
for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) jobs.push([r, c]);
for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map(async ([r, c]) => {
  const b = await sharp(big.data, { raw: { width: 8192, height: 8192, channels: big.info.channels }, limitInputPixels: false })
    .extract({ left: c * 512, top: r * 512, width: 512, height: 512 }).webp({ quality: 80, effort: 5 }).toBuffer();
  await up(`t/${r}_${c}.webp`, b); bytes += b.length;
}));
console.log(`uploaded the ${tag} ground, ${(bytes / 1e6).toFixed(1)} MB, to ${base}`);
