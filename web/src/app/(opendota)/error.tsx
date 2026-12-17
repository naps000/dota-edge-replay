"use client";

import { usePathname } from "next/navigation";

// Shown when OpenDota is rate limiting us or down. Errors are not cached, so a retry fetches fresh data.
export default function OdError({ error, reset }: { error: Error; reset: () => void }) {
  // the same match or player on OpenDota's own site, so a busy moment here is not a dead end
  const m = (usePathname() || "").match(/^\/(matches|players)\/(\d+)/);
  return (
    <div className="panel od-empty">
      <h1>OpenDota did not answer</h1>
      <p className="mut">{error.message && !error.message.startsWith("An error occurred") ? error.message : "The public stats source is busy or unreachable."} Nothing is wrong with your request; this usually clears in a minute.</p>
      <button onClick={reset}>Try again</button>
      {m && <p className="small"><a href={`https://www.opendota.com/${m[1]}/${m[2]}`} target="_blank" rel="noopener noreferrer">Open this {m[1] === "matches" ? "match" : "player"} on OpenDota ↗</a></p>}
    </div>
  );
}
