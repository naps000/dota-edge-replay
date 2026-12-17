"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const LINKS: [string, string, string[]][] = [
  ["/prepare/", "Prepare", ["/prepare"]], ["/review/", "Review", ["/review"]], ["/replays/", "Replays", ["/replays", "/match"]],
  ["/heroes/", "Heroes", ["/heroes", "/hero/"]], ["/meta/", "Meta", ["/meta"]], ["/pro/", "Pro", ["/pro"]],
  ["/players/", "Players", ["/players", "/matches"]], ["/stats/heroes/", "Hero stats", ["/stats"]], ["/overlay/", "Overlay", ["/overlay"]], ["/model-training/", "Model training", ["/model-training"]],
];

// A section root matches the page itself and pages below it, never a longer name: "/match" covers /match/123 but not /matches/123.
export const inSection = (path: string, roots: string[]) =>
  roots.some((r) => r.endsWith("/") ? path.startsWith(r) : path === r || path.startsWith(r + "/"));

// Main menu. The current section is marked; Teams is listed but private and not open.
export default function Nav() {
  const path = usePathname() || "/";
  return (
    <nav aria-label="Main">
      {LINKS.map(([href, label, roots]) => {
        const on = inSection(path, roots);
        return <Link key={href} href={href} aria-current={on ? "page" : undefined}>{label}</Link>;
      })}
      <span className="navsoon" aria-disabled="true" title="Team analytics is private and not open yet">Teams<i>Private</i></span>
    </nav>
  );
}
