// Cross-check: web/src/lib/detl.ts must decode DETL files to exactly the schema-3 JSON they were made from.
// Usage (from web/): npx tsx ../pipeline/dataset/verify_detl_ts.mts <detl_dir> <id>:<schema3.json.gz> [...]
import fs from "node:fs";
import zlib from "node:zlib";
import { decodeCoreJson, decodeCreepsJson } from "../../web/src/lib/detl.ts";
const [dir, ...pairs] = process.argv.slice(2);
let bad = 0;
// order-insensitive deep equality for objects, exact for numbers/strings/arrays
const eq = (a: any, b: any): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => eq(a[k], b[k]));
};
for (const p of pairs) {
  const [id, src] = p.split(":");
  const want = JSON.parse(zlib.gunzipSync(fs.readFileSync(src)).toString());
  const core = decodeCoreJson(new Uint8Array(fs.readFileSync(`${dir}/${id}.core.detl`)));
  const creeps = decodeCreepsJson(new Uint8Array(fs.readFileSync(`${dir}/${id}.creeps.detl`)));
  const got = { ...core, creeps };
  const diff = Object.keys(want).filter((k) => !eq(got[k], want[k]));
  console.log(id, diff.length ? `MISMATCH in ${diff.join(",")}` : "identical to schema-3 source", `(${want.frames.t.length} frames, ${want.creeps.tracks.length} creep tracks)`);
  bad += diff.length ? 1 : 0;
}
process.exit(bad ? 1 : 0);
