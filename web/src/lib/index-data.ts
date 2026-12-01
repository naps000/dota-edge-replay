import fs from "node:fs";
import path from "node:path";
import type { MatchSummary } from "./types";

// Read at build time (static export).
export function readIndex(): { matches: MatchSummary[]; generated_at?: string } {
  const p = path.join(process.cwd(), "public", "data", "index.json");
  if (!fs.existsSync(p)) return { matches: [] };
  return JSON.parse(fs.readFileSync(p, "utf8"));
}
