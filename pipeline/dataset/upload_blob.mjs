// Upload DETL files to Vercel Blob (public read). Needs BLOB_READ_WRITE_TOKEN in the environment
// (created when a Blob store is connected to the Vercel project; never commit it).
// Usage: node upload_blob.mjs <detl_dir> <prefix e.g. timelines/v2/> <urls_out.json>
import { put, head } from "@vercel/blob";
import fs from "node:fs";
import path from "node:path";
const [dir, prefix, outFile] = process.argv.slice(2);
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error("BLOB_READ_WRITE_TOKEN is not set"); process.exit(2); }
const urls = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : {};
let bytes = 0, n = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".detl")).sort()) {
  const key = prefix + f;
  if (urls[key]) continue;
  const body = fs.readFileSync(path.join(dir, f));
  const r = await put(key, body, { access: "public", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/octet-stream", cacheControlMaxAge: 31536000 });
  urls[key] = r.url; bytes += body.length; n++;
  if (n % 20 === 0) { fs.writeFileSync(outFile, JSON.stringify(urls, null, 1)); console.log(n, "uploaded"); }
}
fs.writeFileSync(outFile, JSON.stringify(urls, null, 1));
console.log(`uploaded ${n} files, ${bytes} bytes; ${Object.keys(urls).length} total in ${outFile}`);
