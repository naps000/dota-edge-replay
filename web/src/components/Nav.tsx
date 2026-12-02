"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const LINKS: [string, string, string[]][] = [
  ["/prepare/", "Prepare", ["/prepare"]], ["/review/", "Review", ["/review"]], ["/replays/", "Replays", ["/replays", "/match"]],
  ["/heroes/", "Heroes", ["/heroes", "/hero/"]], ["/meta/", "Meta", ["/meta"]],
  ["/players/", "Players", ["/players", "/matches"]], ["/stats/heroes/", "Hero stats", ["/stats"]], ["/overlay/", "Overlay", ["/overlay"]],
];

// Main menu. The current section is marked; Teams is listed but private and not open.
export default function Nav() {
  const path = usePathname() || "/";
  return (
    <nav aria-label="Main">
      {LINKS.map(([href, label, roots]) => {
        const on = roots.some((r) => path.startsWith(r));
        return <Link key={href} href={href} aria-current={on ? "page" : undefined}>{label}</Link>;
      })}
      <span className="navsoon" aria-disabled="true" title="Team analytics is private and not open yet">Teams<i>Private</i></span>
    </nav>
  );
}
