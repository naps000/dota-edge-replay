import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DOTA EDGE", short_name: "DOTA EDGE",
    description: "Prepare, review and study Dota 2 with data from Immortal and pro games.",
    start_url: "/", display: "standalone", background_color: "#06080b", theme_color: "#06080b",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }, { src: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  };
}
