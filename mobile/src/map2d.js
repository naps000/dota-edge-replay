// Top-down canvas view: backdrop, buildings, creeps, wards, heroes, cast labels, kills, fog.
import { MAP, toU, toV, FOG, fogGrid, visible } from './world.js';
import { ASSET, TEAM } from './data.js';

const COL = { 2: '#5fd38d', 3: '#ff5a4e', n: '#c9b27a' };

export class Map2D {
  constructor(canvas, match, app) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.m = match; this.app = app;
    this.img = new Image(); this.img.src = `${ASSET}/map-1024.webp`;
    this.img.onload = () => { this.dirty = true; };
    this.icons = {};
    for (const h of match.heroes) {
      const im = new Image(); im.src = `${ASSET}/icons/${h.short}.webp`; im.onload = () => (this.dirty = true);
      this.icons[h.slot] = im;
    }
    // camera: world point at canvas centre, CSS px per world unit
    this.cx = 0; this.cy = 0; this.scale = 1;
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = this.fogCanvas.height = FOG.n;
    this.fogImg = this.fogCanvas.getContext('2d').createImageData(FOG.n, FOG.n);
    this.resize();
    this.fit();
    this.bindInput();
    new ResizeObserver(() => { this.resize(); this.dirty = true; }).observe(canvas);
  }

  upgradeBackdrop() {
    if (this.hiRes) return;
    this.hiRes = true;
    const im = new Image(); im.src = `${ASSET}/map-2048.webp`;
    im.onload = () => { this.img = im; this.dirty = true; };
  }

  resize() {
    const r = this.c.getBoundingClientRect();
    this.W = r.width; this.Hh = r.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.c.width = Math.round(r.width * this.dpr); this.c.height = Math.round(r.height * this.dpr);
  }
  fit() { this.cx = 0; this.cy = 0; this.scale = Math.min(this.W, this.Hh) / 17400; this.minScale = this.scale * 0.9; }
  focus(x, y, zoom = 2.6) { this.cx = x; this.cy = y; this.scale = this.minScale / 0.9 * zoom; this.dirty = true; }

  sx(x) { return (x - this.cx) * this.scale + this.W / 2; }
  sy(y) { return (this.cy - y) * this.scale + this.Hh / 2; }
  wx(px) { return (px - this.W / 2) / this.scale + this.cx; }
  wy(py) { return this.cy - (py - this.Hh / 2) / this.scale; }

  bindInput() {
    const pts = new Map();
    let start = null, pinch = null, moved = false, lastTap = 0;
    const c = this.c;
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pts.size === 1) { start = { x: e.offsetX, y: e.offsetY, cx: this.cx, cy: this.cy }; moved = false; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), scale: this.scale, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: this.cx, cy: this.cy };
        moved = true;
      }
    });
    c.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const ns = Math.min(this.minScale * 14, Math.max(this.minScale, pinch.scale * d / pinch.d));
        // keep the world point under the pinch midpoint fixed
        const wx = (pinch.mx - this.W / 2) / pinch.scale + pinch.cx, wy = pinch.cy - (pinch.my - this.Hh / 2) / pinch.scale;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.scale = ns; this.cx = wx - (mx - this.W / 2) / ns; this.cy = wy + (my - this.Hh / 2) / ns;
        this.app.unfollow(); this.dirty = true;
      } else if (pts.size === 1 && start) {
        const dx = e.offsetX - start.x, dy = e.offsetY - start.y;
        if (Math.hypot(dx, dy) > 8) moved = true;
        if (moved) { this.cx = start.cx - dx / this.scale; this.cy = start.cy + dy / this.scale; this.app.unfollow(); this.dirty = true; }
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0) {
        if (!moved) {
          const now = performance.now();
          if (now - lastTap < 300) { this.fit(); this.dirty = true; lastTap = 0; return; }
          lastTap = now;
          this.tap(e.offsetX, e.offsetY);
        }
        start = null;
      }
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const k = Math.exp(-e.deltaY * 0.0015);
      const wx = this.wx(e.offsetX), wy = this.wy(e.offsetY);
      this.scale = Math.min(this.minScale * 14, Math.max(this.minScale, this.scale * k));
      this.cx = wx - (e.offsetX - this.W / 2) / this.scale; this.cy = wy + (e.offsetY - this.Hh / 2) / this.scale;
      this.dirty = true;
    }, { passive: false });
  }

  tap(px, py) {
    let best = null, bd = 34;
    for (const h of this.m.heroes) {
      const p = this.app.state[h.slot];
      if (!p) continue;
      const d = Math.hypot(this.sx(p.x) - px, this.sy(p.y) - py);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) return this.app.select(best.slot);
    // nearest fight marker within view
    const t = this.app.t;
    const f = this.m.fights.find(f => t >= f.t0 - 2 && t <= f.t1 + 6 && Math.hypot(this.sx(f.x) - px, this.sy(f.y) - py) < 60);
    if (f) return this.app.openFight(f);
    this.app.select(null);
  }

  updateFog(team) {
    const d = this.fogImg.data, g = fogGrid[team], n = FOG.n;
    // grid row 0 is the south edge; image row 0 is the top
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const v = g[j * n + i], k = ((n - 1 - j) * n + i) * 4;
      d[k] = 4; d[k + 1] = 6; d[k + 2] = 10; d[k + 3] = v ? 0 : 150;
    }
    this.fogCanvas.getContext('2d').putImageData(this.fogImg, 0, 0);
  }

  draw() {
    const { ctx, m, app } = this; const t = app.t; const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, this.W, this.Hh);
    // backdrop
    if (this.img.complete && this.img.naturalWidth) {
      const x = this.sx(MAP.x0), y = this.sy(MAP.ytop);
      ctx.globalAlpha = 0.92;
      ctx.drawImage(this.img, x, y, MAP.w * this.scale, MAP.h * this.scale);
      ctx.globalAlpha = 1;
    }
    if (!m.isDay(t)) { ctx.fillStyle = 'rgba(10,20,60,0.22)'; ctx.fillRect(0, 0, this.W, this.Hh); }
    const fogTeam = app.fogTeam;
    if (fogTeam) {
      const x = this.sx(FOG.min), y = this.sy(FOG.min + FOG.size), s = FOG.size * this.scale;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.fogCanvas, x, y, s, s);
    }
    const seen = (team, x, y) => !fogTeam || team === fogTeam || visible(fogTeam, x, y);
    const z = this.scale / this.minScale; // 1 = whole map
    if (z > 2.2) this.upgradeBackdrop(); // sharper backdrop only once you zoom in
    // buildings
    for (const b of m.buildings) {
      const alive = m.buildingAlive(b, t);
      const x = this.sx(b.x), y = this.sy(b.y);
      const r = b.kind === 'ancient' ? 9 : b.kind === 'tower' ? 5 : b.kind === 'barracks' ? 4 : 2.5;
      ctx.fillStyle = alive ? COL[b.team] : 'rgba(120,120,120,0.35)';
      ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (b.kind === 'tower') ctx.rect(x - r, y - r, 2 * r, 2 * r);
      else if (b.kind === 'ancient') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
      else ctx.arc(x, y, r, 0, 7);
      ctx.fill(); ctx.stroke();
    }
    // creeps
    const cr = Math.max(1.6, Math.min(4, 1.4 * z ** 0.6));
    m.creepsAt(t, (c, wx, wy, hp) => {
      if (c.kind === 'roshan') {
        if (hp <= 0) return;
        const x = this.sx(wx), y = this.sy(wy);
        ctx.fillStyle = '#e8a33c'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#000'; ctx.font = '700 9px system-ui'; ctx.textAlign = 'center'; ctx.fillText('R', x, y + 3);
        return;
      }
      if (!seen(c.team, wx, wy)) return;
      ctx.fillStyle = c.team === 2 ? 'rgba(95,211,141,0.9)' : c.team === 3 ? 'rgba(255,90,78,0.9)' : 'rgba(201,178,122,0.75)';
      ctx.fillRect(this.sx(wx) - cr / 2, this.sy(wy) - cr / 2, cr, cr);
    });
    // wards
    for (const w of m.wardsAt(t)) {
      if (!seen(w.team, w.x, w.y)) continue;
      const x = this.sx(w.x), y = this.sy(w.y);
      ctx.fillStyle = w.type === 'obs' ? '#ffd257' : '#5bb7ff';
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 4.5, y + 3); ctx.lineTo(x - 4.5, y + 3); ctx.closePath(); ctx.fill(); ctx.stroke();
      if (w.type === 'obs' && z > 2.2) {
        ctx.strokeStyle = 'rgba(255,210,87,0.25)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, 1500 * this.scale, 0, 7); ctx.stroke();
      }
    }
    // kills in the last 4 s
    for (let i = m.kills.length - 1; i >= 0; i--) {
      const k = m.kills[i];
      if (k.t > t) continue;
      if (t - k.t > 4) break;
      const a = 1 - (t - k.t) / 4, x = this.sx(k.x), y = this.sy(k.y), r = 10 + 14 * (1 - a);
      ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(x - r * .5, y - r * .5); ctx.lineTo(x + r * .5, y + r * .5); ctx.moveTo(x + r * .5, y - r * .5); ctx.lineTo(x - r * .5, y + r * .5); ctx.stroke();
    }
    // casts: ring for AoE spells + label
    const labels = [];
    for (let i = app.castIdx - 1; i >= 0; i--) {
      const e = m.casts[i];
      if (t - e.t > 1.6) break;
      if (e.t > t) continue;
      const p = app.state[e.hero];
      if (!p || !seen(m.heroes[e.hero].team, p.x, p.y)) continue;
      const nm = m.names[e.name] || {};
      const a = 1 - (t - e.t) / 1.6;
      const x = this.sx(p.x), y = this.sy(p.y);
      const col = m.heroes[e.hero].team === 2 ? '95,211,141' : '255,90,78';
      if (e.type === 'ability') {
        const rad = (nm.r || 250) * this.scale * (0.6 + 0.4 * (1 - a));
        ctx.strokeStyle = `rgba(${col},${a * 0.9})`; ctx.lineWidth = nm.big ? 3 : 1.6;
        ctx.beginPath(); ctx.arc(x, y, Math.max(8, rad), 0, 7); ctx.stroke();
        if (e.target >= 0 && app.state[e.target]) {
          const q = app.state[e.target];
          ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(this.sx(q.x), this.sy(q.y)); ctx.stroke(); ctx.setLineDash([]);
        }
      }
      if (z > 1.6 || nm.big || app.sel === e.hero) labels.push({ x, y, a, text: nm.n || e.name, big: nm.big, item: e.type === 'item_use', slot: e.hero });
    }
    // heroes
    const R = Math.max(11, Math.min(20, 9 * z ** 0.45));
    const order = m.heroes.slice().sort((a, b) => (a.slot === app.sel) - (b.slot === app.sel));
    for (const h of order) {
      const p = app.state[h.slot];
      if (!p) continue;
      if (!seen(h.team, p.x, p.y)) continue;
      const x = this.sx(p.x), y = this.sy(p.y);
      ctx.save();
      ctx.globalAlpha = p.alive ? 1 : 0.35;
      ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fillStyle = '#111'; ctx.fill();
      ctx.save(); ctx.clip();
      const im = this.icons[h.slot];
      if (im.complete && im.naturalWidth) ctx.drawImage(im, x - R * 0.82, y - R * 0.82, R * 1.64, R * 1.64);
      ctx.restore();
      ctx.lineWidth = h.slot === app.sel ? 3.5 : 2.2;
      ctx.strokeStyle = h.slot === app.sel ? '#fff' : COL[h.team];
      ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.stroke();
      // hp arc
      if (p.alive && p.maxhp) {
        ctx.strokeStyle = COL[h.team]; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, R + 3.5, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * (p.hp / p.maxhp)); ctx.stroke();
      }
      ctx.restore();
    }
    // labels last, on top
    ctx.textAlign = 'center';
    for (const L of labels) {
      ctx.font = `${L.big ? 700 : 600} ${L.big ? 12 : 10.5}px system-ui, sans-serif`;
      const w = ctx.measureText(L.text).width + 12, y = L.y - R - 14 - (1 - L.a) * 10;
      ctx.globalAlpha = Math.min(1, L.a * 1.6);
      ctx.fillStyle = L.item ? 'rgba(30,30,34,0.85)' : L.big ? 'rgba(120,40,160,0.9)' : 'rgba(16,20,28,0.85)';
      roundRect(ctx, L.x - w / 2, y - 10, w, 16, 8); ctx.fill();
      ctx.fillStyle = L.item ? '#d6c58c' : '#fff'; ctx.fillText(L.text, L.x, y + 2);
      ctx.globalAlpha = 1;
    }
    // fight marker while a fight is on
    for (const f of m.fights) {
      if (t < f.t0 || t > f.t1 + 3 || f.n < 2) continue;
      const x = this.sx(f.x), y = this.sy(f.y);
      ctx.strokeStyle = 'rgba(255,200,80,0.8)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.arc(x, y, Math.max(30, 1400 * this.scale), 0, 7); ctx.stroke(); ctx.setLineDash([]);
    }
    this.dirty = false;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
export { COL };
