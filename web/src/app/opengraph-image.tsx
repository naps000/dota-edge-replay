import { ImageResponse } from "next/og";
import { readSite } from "@/lib/site";

// The picture shown when a link to the site is shared.
export const alt = "DOTA EDGE: prepare, review and study Dota 2 with data from Immortal and pro games";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  const t = readSite().totals;
  const bar = (color: string, width: number, left: number) => <div style={{ display: "flex", width, height: 34, background: color, marginLeft: left, transform: "skewX(-18deg)" }} />;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#06080b", color: "#f3f5f7", padding: 72, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>{bar("#f3f5f7", 120, 30)}{bar("#45c8ff", 92, 15)}{bar("#f3f5f7", 136, 0)}</div>
          <div style={{ display: "flex", fontSize: 54, fontWeight: 800, letterSpacing: 3 }}>DOTA&nbsp;<span style={{ color: "#45c8ff" }}>EDGE</span></div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 92, fontWeight: 800, lineHeight: 1, letterSpacing: -1 }}>GET BETTER AT DOTA,</div>
          <div style={{ display: "flex", fontSize: 92, fontWeight: 800, lineHeight: 1.05, letterSpacing: -1, color: "#45c8ff" }}>ONE GAME AT A TIME</div>
          <div style={{ display: "flex", fontSize: 30, color: "#a9b3bf", marginTop: 22 }}>Prepare, review and study with what Immortal and pro players actually do.</div>
        </div>
        <div style={{ display: "flex", gap: 44, fontSize: 28, color: "#8a95a3" }}>
          <span>{t.all.toLocaleString("en")} matches analysed</span><span>{t.replays} replays</span><span>{t.heroes} hero guides</span><span>Patch {t.patch}</span>
        </div>
      </div>
    ),
    size,
  );
}
