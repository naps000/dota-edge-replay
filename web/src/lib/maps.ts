// Patch-versioned map backdrops. Add a new entry when a newer top-down render exists and
// point the patch at it in PATCH_MAPS. Positions always come from the replay; the backdrop is cosmetic.
export interface Backdrop {
  id: string;
  src: string;
  // World rectangle covered by the image (game units). Calibrated so replay towers/barracks
  // land on the rendered buildings (checked against match 9111733545).
  x0: number;
  y0: number;
  // Width/height of the covered world rectangle (the 7.42 render is not square in game units).
  w: number;
  h: number;
  attribution: string;
  // Sharper ground for the 3D view on desktops (Blob, built by the models workflow with tier=ground): the whole map at 4096 and
  // the map at 8192 in 16 x 16 tiles of 512 (row 0 at the top), same world rectangle as src.
  // relief: the map's real terrain heights and props for the 3D view on desktops (Blob, built by the models workflow with tier=relief).
  hd?: { src: string; tiles: string; relief?: string };
}

export const BACKDROPS: Record<string, Backdrop> = {
  "7.40": {
    id: "7.40",
    src: "/maps/7.40/map.webp",
    // ReDota's 7.33+ calibration: 19134 units square, shifted -1.2% x / +0.3% y.
    x0: -19134 / 2 - 0.012 * 19134,
    y0: -19134 / 2 + 0.003 * 19134,
    w: 19134,
    h: 19134,
    attribution:
      "Top-down 7.40 map render by u/Bu3nyy (via ReDota, MIT). Dota 2 map art © Valve Corporation.",
  },
  "7.42": {
    id: "7.42",
    src: "/maps/7.42/map.webp",
    // Top-down 7.42 (v3, client build 6980) render from sikleq/Oldgrowth, 4096 px square image
    // covering 19980 x 20895 world units. Calibrated by landmark fit (Twin Gates, lotus pools,
    // wisdom shrines, ancients) and verified on all 22 towers of match 9111733545 (<= ~25 units).
    x0: -9990,
    y0: 10127 - 4096 * 5.1015,
    w: 4096 * 4.878,
    h: 4096 * 5.1015,
    attribution:
      "Top-down 7.42 map render from sikleq/Oldgrowth (tables and scripts free to use). Dota 2 map art © Valve Corporation.",
    // 7.42a (client build 7006) stumps render: same ground, trees replaced by their stumps so the 3D trees stand on real forest floor
    hd: { src: "https://ywuao49dfdwlnfhh.public.blob.vercel-storage.com/maps/7.42a-v2/hd4096.webp", tiles: "https://ywuao49dfdwlnfhh.public.blob.vercel-storage.com/maps/7.42a-v2/t/", relief: "https://ywuao49dfdwlnfhh.public.blob.vercel-storage.com/maps/7.42a-v2/r2/3d/" },
  },
};

export interface PatchMap {
  backdrop: string | null;
  // Known differences between the backdrop terrain and this patch. Shown in the UI.
  staleNotes: string[];
}

export const PATCH_MAPS: Record<string, PatchMap> = {
  "7.40": { backdrop: "7.40", staleNotes: [] },
  "7.41": { backdrop: "7.40", staleNotes: ["Terrain image is from 7.40 and may differ slightly from this patch. Markers come from the replay."] },
  "7.42": { backdrop: "7.42", staleNotes: [] },
};

export function mapForPatch(patch: string): { backdrop: Backdrop | null; staleNotes: string[] } {
  // Letter patches (7.42a, 7.42b, ...) share the map of their base patch.
  const pm = PATCH_MAPS[patch] ?? PATCH_MAPS[patch.replace(/[a-z]+$/, "")];
  if (pm) return { backdrop: pm.backdrop ? BACKDROPS[pm.backdrop] : null, staleNotes: pm.staleNotes };
  // Unknown (newer) patch: use the latest backdrop with a warning.
  const latest = Object.keys(BACKDROPS).sort().at(-1)!;
  return {
    backdrop: BACKDROPS[latest],
    staleNotes: [`Terrain image is from ${latest} and may differ from patch ${patch || "unknown"}. Markers come from the replay.`],
  };
}
