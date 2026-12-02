// Reads the ten hero portraits from a screenshot of the game's top bar, so nobody has to click the enemy heroes in.
//
// It looks only at a picture of the screen (the same thing a recording or streaming tool sees); it never touches
// the game. The portrait size differs with resolution and HUD scale, so the player's own hero, which the game
// reports, is found first and used as the yardstick; the other nine are then matched at that size and height.
// Arcana and persona portraits are known too. Anything it is not sure about is left out, and the player can click
// the missing heroes in.
"use strict";

const SCALES = [];                       // portrait height as a share of the screen height
for (let f = 0.026; f <= 0.0521; f += 0.002) SCALES.push(f);
const BAND = 0.09;                       // the top bar lives in the top 9% of the screen
const HALF = 0.62;                       // and within this many screen-heights either side of the centre
const CROP = { x: 0.24, w: 0.52, y: 0.14, h: 0.72 };   // middle of the portrait: the slanted edges and colour bar are ignored
const ACCEPT = 0.62, OWN_ACCEPT = 0.55;  // similarity (1 = identical) needed to accept a hero / the yardstick

function resize(src, sw, sh, dw, dh) {   // RGB, area average when shrinking, bilinear otherwise
  const out = new Float32Array(dw * dh * 3), fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const x0 = x * fx, x1 = (x + 1) * fx, y0 = y * fy, y1 = (y + 1) * fy;
    let r = 0, g = 0, b = 0, wsum = 0;
    for (let yy = Math.floor(y0); yy < Math.min(sh, Math.ceil(y1)); yy++) {
      const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
      for (let xx = Math.floor(x0); xx < Math.min(sw, Math.ceil(x1)); xx++) {
        const w = wy * (Math.min(xx + 1, x1) - Math.max(xx, x0)), i = (yy * sw + xx) * 3;
        r += src[i] * w; g += src[i + 1] * w; b += src[i + 2] * w; wsum += w;
      }
    }
    const o = (y * dw + x) * 3; out[o] = r / wsum; out[o + 1] = g / wsum; out[o + 2] = b / wsum;
  }
  return out;
}

// The middle of a hero portrait at a given size, with its mean removed and length scaled to 1.
function patch(tpl, tw0, th0, tw, th) {
  const full = resize(tpl, tw0, th0, tw, th);
  const x0 = Math.round(tw * CROP.x), w = Math.max(4, Math.round(tw * CROP.w)), y0 = Math.round(th * CROP.y), h = Math.max(4, Math.round(th * CROP.h));
  const v = new Float32Array(w * h * 3); let mean = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { const val = full[((y0 + y) * tw + x0 + x) * 3 + c]; v[(y * w + x) * 3 + c] = val; mean += val; }
  mean /= v.length; let norm = 0;
  for (let i = 0; i < v.length; i++) { v[i] -= mean; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return { v, w, h, x0, y0 };
}

// Similarity between a patch and the strip at (x, y) of the portrait's top-left corner: -1 … 1.
function score(strip, sw, p, x, y) {
  const { v, w, h } = p, n = v.length, row = w * 3; let sum = 0, sq = 0, dot = 0, k = 0;
  for (let yy = 0; yy < h; yy++) {
    let i = ((y + p.y0 + yy) * sw + x + p.x0) * 3;
    for (let e = i + row; i < e; i++, k++) { const s = strip[i]; sum += s; sq += s * s; dot += s * v[k]; }
  }
  const varr = sq - (sum * sum) / n;
  return varr < n * 20 ? 0 : dot / Math.sqrt(varr);   // flat areas (black bars, fog) match nothing
}

const pause = () => new Promise((r) => setImmediate(r));

// bitmap: BGRA bytes of the whole screen. templates: {w, h, heroes: {key: [Uint8Array RGB, …]}} (see load). own: the player's hero key.
// Returns {ok, reason, scale, slots: [{hero, side: "left" | "right", x, score}]} with x as a share of the screen width.
async function detect(bitmap, W, H, templates, own) {
  const sh = Math.ceil(H * BAND), cx = W / 2, left = Math.max(0, Math.floor(cx - HALF * H)), sw = Math.min(W, Math.ceil(cx + HALF * H)) - left;
  const strip = new Float32Array(sw * sh * 3);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = (y * W + left + x) * 4, o = (y * sw + x) * 3; strip[o] = bitmap[i + 2]; strip[o + 1] = bitmap[i + 1]; strip[o + 2] = bitmap[i]; }
  const { w: tw0, h: th0, heroes } = templates;
  if (!heroes[own]) return { ok: false, reason: "own hero unknown", slots: [] };

  // 1. the yardstick: where, and how large, is the player's own hero? Keep the best place at each size.
  const cands = [];
  for (const f of SCALES) {
    const th = Math.round(f * H), tw = Math.round(th * 16 / 9); if (th < 8 || th >= sh) continue;
    let best = { s: -1 };
    heroes[own].forEach((tpl, look) => {
      const p = patch(tpl, tw0, th0, tw, th);
      for (let y = 0; y + th <= sh; y += 2) for (let x = 0; x + tw <= sw; x += 2) { const s = score(strip, sw, p, x, y); if (s > best.s) best = { s, x, y, th, tw, look }; }
    });
    if (best.s >= OWN_ACCEPT && !cands.some((c) => c.th === th)) cands.push(best);
    await pause();
  }
  if (!cands.length) return { ok: false, reason: "top bar not found", slots: [] };
  cands.sort((a, b) => b.s - a.s);

  // 2. every hero at that size along that row. A wrong yardstick finds few heroes, so up to three are tried.
  let result = null;
  for (let best of cands.slice(0, 3)) {
    for (const dth of [-1, 0, 1]) {         // fine tune size and position around the coarse hit
      const th = best.th + dth, tw = Math.round(th * 16 / 9), p = patch(heroes[own][best.look], tw0, th0, tw, th);
      for (let y = Math.max(0, best.y - 2); y <= best.y + 2 && y + th <= sh; y++) for (let x = Math.max(0, best.x - 3); x <= best.x + 3 && x + tw <= sw; x++) {
        const s = score(strip, sw, p, x, y); if (s > best.s) best = { s, x, y, th, tw, look: best.look };
      }
    }
    const { th, tw } = best, found = []; let n = 0;
    for (const key of Object.keys(heroes)) {
      let top = { s: -1, x: 0 };
      for (const tpl of heroes[key]) {
        const p = patch(tpl, tw0, th0, tw, th);
        let hit = { s: -1, x: 0 };   // every second column on the yardstick's row first, then the neighbours of the best place
        for (let x = 0; x + tw <= sw; x += 2) { const s = score(strip, sw, p, x, best.y); if (s > hit.s) hit = { s, x }; }
        if (hit.s < ACCEPT - 0.2) continue;
        for (let y = Math.max(0, best.y - 1); y <= best.y + 1 && y + th <= sh; y++) for (let x = Math.max(0, hit.x - 1); x <= hit.x + 1 && x + tw <= sw; x++) { const s = score(strip, sw, p, x, y); if (s > hit.s) hit = { s, x }; }
        if (hit.s > top.s) top = hit;
      }
      if (key === own) found.push({ hero: key, s: Math.max(top.s, best.s), x: best.x }); else if (top.s >= ACCEPT) found.push({ hero: key, s: top.s, x: top.x });
      if (++n % 8 === 0) await pause();
    }
    // keep the best hero per place: at most five each side of the clock
    found.sort((a, b) => b.s - a.s);
    const slots = [], count = { left: 0, right: 0 };
    for (const c of found) {
      const mid = left + c.x + tw / 2, side = mid < cx ? "left" : "right";
      if (count[side] >= 5 || slots.some((s) => Math.abs(s.px - c.x) < tw * 0.7)) continue;
      count[side]++; slots.push({ hero: c.hero, side, px: c.x, x: mid / W, score: Math.round(c.s * 100) / 100 });
    }
    if (!result || slots.length > result.slots.length) result = { scale: Math.round((th / H) * 1000) / 1000, slots };
    if (slots.length >= 9) break;
  }
  result.slots.sort((a, b) => a.x - b.x);
  return { ok: true, scale: result.scale, slots: result.slots.map(({ px, ...s }) => s) };
}

// Templates as the companion serves them (base64 RGB) -> typed arrays.
function load(json) {
  const heroes = {};
  // each hero has one or more looks: the standard portrait, then any arcana or persona portraits
  for (const [k, looks] of Object.entries(json.heroes || {})) heroes[k] = [].concat(looks).map((b64) => Uint8Array.from(Buffer.from(b64, "base64")));
  return { w: json.w, h: json.h, heroes };
}

module.exports = { detect, load };
