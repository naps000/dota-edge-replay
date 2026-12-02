import Link from "next/link";
import "./od.css";

// Shared frame for the OpenDota-powered public stats: players, hero stats by rank, and match scoreboards.
export default function OpenDotaLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="od">
      {children}
      <p className="od-credit">
        Data from <a href="https://www.opendota.com/" target="_blank" rel="noopener noreferrer">OpenDota</a>, cached up to a day (players: an hour).
        Patch 7.42a era. Hero and item art and the rank medals are Valve&apos;s. Dota 2 is a trademark of Valve Corporation; this fan project is not affiliated with Valve.
        {" "}<Link href="/players/">Players</Link> · <Link href="/stats/heroes/">Hero stats</Link>
      </p>
    </div>
  );
}
