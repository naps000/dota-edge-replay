// Upload the built 3D models (.glbz) to Vercel Blob and write the manifest the replay view reads.
// Needs BLOB_READ_WRITE_TOKEN. Usage: node upload_models.mjs <models_dir> <prefix e.g. models/v1/> <manifest_out.json>
import { put } from "@vercel/blob";
import fs from "node:fs";
import path from "node:path";
const [dir, prefix, outFile] = process.argv.slice(2);
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error("BLOB_READ_WRITE_TOKEN is not set"); process.exit(2); }
const built = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
let base = "", bytes = 0;
for (const name of [...built.heroes, ...built.units]) {
  const body = fs.readFileSync(path.join(dir, name + ".glbz"));
  const r = await put(`${prefix}${name}.glbz`, body, { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream", cacheControlMaxAge: 31536000 });
  base ||= r.url.slice(0, r.url.length - `${name}.glbz`.length); bytes += body.length;
}
fs.writeFileSync(outFile, JSON.stringify({ base, heroes: built.heroes, units: built.units }));
console.log(`uploaded ${built.heroes.length} heroes and ${built.units.length} units, ${(bytes / 1e6).toFixed(1)} MB, to ${base}`);
