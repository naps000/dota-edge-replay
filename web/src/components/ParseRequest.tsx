"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type State = { status: string; message: string; url?: string };

// Asks for the full map replay of a match that is not on the site yet, and keeps an eye on it until it is.
export default function ParseRequest({ matchId }: { matchId: string }) {
  const [st, setSt] = useState<State | null>(null), [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const check = useCallback(async () => {
    try { const r = await fetch(`/api/parse/?match=${matchId}`, { cache: "no-store" }); setSt(await r.json()); } catch { /* keep the last answer */ }
  }, [matchId]);
  useEffect(() => { setSt(null); check(); }, [check]);
  useEffect(() => {   // while it is on its way, look again every half minute
    if (timer.current) clearInterval(timer.current);
    if (st && (st.status === "queued" || st.status === "running")) timer.current = setInterval(check, 30000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [st, check]);
  const ask = async () => {
    setBusy(true);
    try { const r = await fetch("/api/parse/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ match_id: matchId }) }); setSt(await r.json()); }
    catch { setSt({ status: "error", message: "Could not reach the site. Try again." }); }
    setBusy(false);
  };
  if (!st) return null;
  const waiting = st.status === "queued" || st.status === "running";
  return (
    <div className={`parsebox ${st.status}`}>
      <b>Full map replay</b>
      {st.status === "ready" ? <span>It is ready. <Link href={st.url || `/match/${matchId}/`}>Watch this match on the map →</Link></span>
        : st.status === "off" ? <span>This match is not on the site. Parsing on request is not switched on yet.</span>
          : waiting ? <span><i className="spin" /> {st.message} You can leave this page and come back; reload to see it.</span>
            : st.status === "none" ? <span>This match is not on the site yet. We can download the replay and add it: the map, fights, smokes, wards and the Why? cards. It takes about ten minutes.</span>
              : <span>{st.message}</span>}
      {(st.status === "none" || st.status === "error" || st.status === "too_new") && <button onClick={ask} disabled={busy}>{busy ? "Asking…" : "Parse this match"}</button>}
    </div>
  );
}
