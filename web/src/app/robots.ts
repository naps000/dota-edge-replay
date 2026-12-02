import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],   // answer engines and search crawlers are all welcome
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
