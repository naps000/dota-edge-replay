// Patch-versioned map backdrops. Add a new entry when a newer top-down render exists and
// point the patch at it in PATCH_MAPS. Positions always come from the replay; the backdrop is cosmetic.
export interface Backdrop {
  id: string;
  src: string;
  // World rectangle covered by the image (game units). Calibrated so replay towers/barracks
  // land on the rendered buildings (checked against match 9111733545).
  x0: number;
  y0: number;
  size: number;
  attribution: string;
}

export const BACKDROPS: Record<string, Backdrop> = {
  "7.40": {
    id: "7.40",
    src: "/maps/7.40/map.webp",
    // ReDota's 7.33+ calibration: 19134 units square, shifted -1.2% x / +0.3% y.
    x0: -19134 / 2 - 0.012 * 19134,
    y0: -19134 / 2 + 0.003 * 19134,
    size: 19134,
    attribution:
      "Top-down 7.40 map render by u/Bu3nyy (via ReDota, MIT). Dota 2 map art © Valve Corporation.",
  },
};

export interface PatchMap {
  backdrop: string | null;
  // Known differences between the backdrop terrain and this patch. Shown in the UI.
  staleNotes: string[];
}

export const PATCH_MAPS: Record<string, PatchMap> = {
  "7.40": { backdrop: "7.40", staleNotes: [] },
  "7.41": { backdrop: "7.40", staleNotes: ["Backdrop is the 7.40 render; check 7.41 notes for small terrain edits."] },
  "7.42": {
    backdrop: "7.40",
    staleNotes: [
      "No 7.42 top-down render is available yet, so the terrain image is from 7.40.",
      "7.42 moved the Twin Gates to the top/bottom map rims, moved the mid T1/T2 towers and reshaped the mid river, and changed several neutral camps.",
      "All markers (towers, gates, camps, shrines, lotus pools, outposts, Roshan/Tormentor spots) are read from this replay, so trust markers over the image.",
    ],
  },
};

export function mapForPatch(patch: string): { backdrop: Backdrop | null; staleNotes: string[] } {
  const pm = PATCH_MAPS[patch];
  if (pm) return { backdrop: pm.backdrop ? BACKDROPS[pm.backdrop] : null, staleNotes: pm.staleNotes };
  // Unknown (newer) patch: use the latest backdrop with a warning.
  const latest = Object.keys(BACKDROPS).sort().at(-1)!;
  return {
    backdrop: BACKDROPS[latest],
    staleNotes: [`No map config for patch ${patch || "unknown"}; showing the ${latest} terrain. Markers come from the replay.`],
  };
}
