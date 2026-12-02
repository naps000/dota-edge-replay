import type { NextConfig } from "next";

// The site used to be a pure static export. The OpenDota pages (/players, /matches, /stats/heroes) need a server to proxy and cache
// OpenDota calls, so the export is gone: every other page is still prerendered at build time, exactly as before.
const nextConfig: NextConfig = {
  images: { unoptimized: true },
  trailingSlash: true,
  // Some routes read files from public/data at request time (the layout footer reads site.json; hero and match pages read index.json).
  // Make sure the serverless bundles contain them.
  outputFileTracingIncludes: {
    "/*": ["./public/data/site.json"],
    "/stats/heroes/[id]": ["./public/data/index.json"],
    "/matches/[id]": ["./public/data/index.json"],
    "/api/parse": ["./public/data/index.json"],
  },
};

export default nextConfig;
