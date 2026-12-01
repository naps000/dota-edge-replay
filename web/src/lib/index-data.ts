import fs from "node:fs";
import path from "node:path";
import type { MatchSummary } from "./types";

// Read at build time (static export).
export function readIndex(): { matches: MatchSummary[]; generated_at?: string } {
  const p = path.join(process.cwd(), "public", "data", "index.json");
  if (!fs.existsSync(p)) return { matches: [] };
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

// Number of matches in the stats dataset (data/stats/*.jsonl at the repo root); 0 if it is not available at build time.
export function statsCount(): number {
  const dir = path.join(process.cwd(), "..", "data", "stats");
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"))
    .reduce((n, f) => n + fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).length, 0);
}
