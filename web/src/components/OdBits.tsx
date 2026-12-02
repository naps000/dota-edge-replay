import Link from "next/link";
import { heroIcon } from "@/lib/dota";
import type { Hero } from "@/lib/opendota/constants";

export function HeroChip({ hero, id }: { hero?: Hero; id: number }) {
  if (!hero) return <span className="mut">Hero #{id}</span>;
  return (
    <Link href={`/stats/heroes/${hero.id}/`} className="od-hero">
      <img src={heroIcon(hero.name)} alt="" width={28} height={28} loading="lazy" />
      <span>{hero.label}</span>
    </Link>
  );
}

export function WinBar({ win, games, label }: { win: number; games: number; label?: string }) {
  const p = games ? (100 * win) / games : 0;
  return (
    <span className="od-winbar" title={label}>
      <i style={{ width: `${Math.min(100, p)}%` }} className={p >= 50 ? "up" : "down"} />
    </span>
  );
}

export const wrClass = (win: number, games: number) => (games < 1 ? "" : win / games >= 0.5 ? "rad" : "dire");
