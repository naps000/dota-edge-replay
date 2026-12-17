import type { MetadataRoute } from "next";
import { readGuides } from "@/lib/guides";
import { readIndex } from "@/lib/index-data";
import { readSite } from "@/lib/site";
import { SITE } from "@/lib/seo";

// Every page worth finding: the cycle, the reference pages, one guide per hero and every replay.
// Player profiles and bare match scoreboards are left out on purpose (see their pages: noindex).
export default function sitemap(): MetadataRoute.Sitemap {
  const built = readSite().totals.built, now = built ? new Date(`${built}T00:00:00Z`) : new Date();
  const page = (path: string, priority: number, changeFrequency: "daily" | "weekly" | "monthly" = "weekly") => ({ url: `${SITE}${path}`, lastModified: now, changeFrequency, priority });
  return [
    page("/", 1, "daily"), page("/prepare/", 0.9), page("/review/", 0.9), page("/replays/", 0.9, "daily"), page("/heroes/", 0.9), page("/meta/", 0.8, "daily"), page("/pro/", 0.7, "daily"),
    page("/stats/heroes/", 0.7, "daily"), page("/players/", 0.5), page("/overlay/", 0.5, "monthly"), page("/data/", 0.4), page("/about/", 0.3, "monthly"),
    ...Object.keys(readGuides().heroes).map((key) => page(`/hero/${key}/`, 0.8)),
    ...readIndex().matches.map((m) => ({ url: `${SITE}/match/${m.match_id}/`, lastModified: m.start_time ? new Date(m.start_time * 1000) : now, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
