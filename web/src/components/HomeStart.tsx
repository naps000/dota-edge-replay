"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ROLE_NAMES, usePlayer } from "@/lib/player";
import { heroIcon } from "@/lib/dota";

// The home page's two ways in: review a match now, or pick up the saved role and heroes.
export default function HomeStart({ names }: { names: Record<string, string> }) {
  const router = useRouter();
  const [id, setId] = useState("");
  const [player, , ready] = usePlayer();
  const go = () => { const m = (id.match(/\d{6,}/) || [""])[0]; router.push(m ? `/review/?match=${m}` : "/review/"); };
  return (
    <div className="start">
      <form className="reviewbox" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <label htmlFor="mid">Just played? Review your game</label>
        <div><input id="mid" value={id} onChange={(e) => setId(e.target.value)} placeholder="Match ID or OpenDota link" inputMode="numeric" /><button>Review</button></div>
      </form>
      {ready && (player.role > 0 || player.heroes.length > 0) ? (
        <div className="mine">
          <span className="mut">Your setup</span>
          {player.role > 0 && <b>{ROLE_NAMES[player.role]}</b>}
          {player.heroes.map((k) => <Link key={k} href={`/replays/?hero=${k}${player.role ? `&role=${player.role}` : ""}`} title={`Study ${names[k] || k} replays`}><img src={heroIcon(k)} alt={names[k] || k} width={26} height={26} /></Link>)}
          <Link href="/prepare/">Open your briefs →</Link>
        </div>
      ) : <div className="mine"><span className="mut">New here?</span> <Link href="/prepare/">Pick your role and heroes →</Link></div>}
    </div>
  );
}
