"use client";

import { useEffect, useState } from "react";

// The visitor's own setup, kept in this browser only: no account, nothing sent anywhere.
export interface Player { role: number; heroes: string[] }
const KEY = "dota-edge-player";
const EMPTY: Player = { role: 0, heroes: [] };

export function usePlayer(): [Player, (p: Player) => void, boolean] {
  const [player, setPlayer] = useState<Player>(EMPTY);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(KEY) || "null");
      if (p && typeof p.role === "number" && Array.isArray(p.heroes)) setPlayer({ role: p.role, heroes: p.heroes.filter((h: unknown) => typeof h === "string").slice(0, 5) });
    } catch { /* private window or blocked storage: the site works without it */ }
    setReady(true);
  }, []);
  const save = (p: Player) => {
    setPlayer(p);
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* not saved; still works for this visit */ }
  };
  return [player, save, ready];
}

export const ROLE_NAMES = ["", "Carry", "Mid", "Offlane", "Soft support", "Hard support"];
