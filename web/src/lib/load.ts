import type { MatchData } from "./types";

// Fetches /data/matches/<id>.json.gz. If the host already decoded it (Content-Encoding: gzip),
// the bytes are plain JSON; otherwise we gunzip in the browser with DecompressionStream.
export async function loadMatch(file: string): Promise<MatchData> {
  const res = await fetch(`/data/${file}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${file}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let text: string;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(ds).text();
  } else {
    text = new TextDecoder().decode(buf);
  }
  return JSON.parse(text) as MatchData;
}
