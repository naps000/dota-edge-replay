import './style.css';
import { loadMatch, clock, ASSET, where } from './data.js';
import { loadElevation, computeFog } from './world.js';
import { Map2D, COL } from './map2d.js';

const $ = s => document.querySelector(s);
const SPEEDS = [1, 2, 4, 8, 16];
const params = new URLSearchParams(location.search);
const MATCH = params.get('m') || '9112853441';

const app = {
  t: 0, playing: false, speed: 4, sel: null, follow: null, fogTeam: 0, fogStamp: 0, view: '2d',
  state: [], castIdx: 0, lastCast: {}, nearEnemy: {}, deathAt: {},
  select, unfollow, openFight,
};
let m, map, v3d = null, v3dLoading = null;

function heroName(slot) { return m.heroes[slot]?.dname ?? '?'; }
function icon(slot, cls = 'hi') { return `<img class="${cls}" src="${ASSET}/icons/${m.heroes[slot].short}.webp" alt="">`; }

async function boot() {
  try {
    m = await loadMatch(MATCH, f => ($('#splashbar').style.width = `${Math.round(f * 100)}%`));
  } catch (e) {
    $('#splashmsg').textContent = String(e.message || e); return;
  }
  await loadElevation();
  app.m = m;
  const t0 = parseFloat(params.get('t'));
  app.t = Number.isFinite(t0) ? t0 : Math.max(-90, (m.kills[0]?.t ?? 0) - 20);
  map = new Map2D($('#map'), m, app);
  buildStrip(); buildTabs(); bindControls();
  $('#splash').remove();
  tick(); requestAnimationFrame(loop);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// ---------- per-frame state ----------
let fogAt = -1e9;
function tick() {
  const t = app.t;
  for (const h of m.heroes) app.state[h.slot] = m.hero(h.slot, t, app.state[h.slot] || {});
  // casts up to t
  let lo = 0, hi = m.casts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (m.casts[mid].t <= t) lo = mid + 1; else hi = mid; }
  app.castIdx = lo;
  app.lastCast = {};
  for (let i = lo - 1; i >= 0 && t - m.casts[i].t < 1; i--) if (m.casts[i].type === 'ability' && app.lastCast[m.casts[i].hero] == null) app.lastCast[m.casts[i].hero] = m.casts[i].t;
  app.deathAt = {};
  for (const k of m.kills) { if (k.t > t) break; app.deathAt[k.target] = k.t; }
  // standing next to a live enemy = probably trading hits (drives the 3D attack animation)
  for (const a of m.heroes) {
    const s = app.state[a.slot]; app.nearEnemy[a.slot] = false;
    if (!s.alive) continue;
    for (const b of m.heroes) {
      if (b.team === a.team) continue;
      const q = app.state[b.slot];
      if (q.alive && (s.x - q.x) ** 2 + (s.y - q.y) ** 2 < 650 * 650) { app.nearEnemy[a.slot] = true; break; }
    }
  }
  if (app.fogTeam && Math.abs(t - fogAt) > 0.25) {
    computeFog(m, t); fogAt = t; app.fogStamp++;
    map.updateFog(app.fogTeam);
  }
  if (app.follow != null && app.view === '2d') {
    const s = app.state[app.follow]; map.cx += (s.x - map.cx) * 0.25; map.cy += (s.y - map.cy) * 0.25;
  }
}

let last = performance.now(), uiAt = 0;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (app.playing) {
    app.t += dt * app.speed;
    if (app.t >= m.end) { app.t = m.end; setPlaying(false); }
  }
  tick();
  if (app.view === '2d') map.draw();
  else if (v3d) v3d.update(app.t, dt, app.playing, app.speed);
  if (now - uiAt > 180) { uiAt = now; updateUI(); }
  drawTimeline();
  requestAnimationFrame(loop);
}

// ---------- header, strip, panel ----------
function updateUI() {
  const t = app.t;
  const [r, d] = m.score(t);
  $('#sr').textContent = r; $('#sd').textContent = d;
  $('#clk').textContent = clock(t);
  $('#dn').className = 'dn ' + (m.isDay(t) ? 'day' : 'night');
  for (const h of m.heroes) {
    const s = app.state[h.slot], el = stripEls[h.slot];
    el.classList.toggle('dead', !s.alive);
    el.classList.toggle('sel', app.sel === h.slot);
    el.querySelector('.hp i').style.width = `${s.maxhp ? (100 * s.hp) / s.maxhp : 0}%`;
    el.querySelector('.mp i').style.width = `${s.maxmana ? (100 * s.mana) / s.maxmana : 0}%`;
    el.querySelector('.lv').textContent = s.level;
  }
  if (app.sel != null) renderCard(); else renderTab();
}

const stripEls = {};
function buildStrip() {
  const strip = $('#strip');
  for (const team of [2, 3]) {
    const row = document.createElement('div'); row.className = `row ${team === 2 ? 'radiant' : 'dire'}`;
    for (const h of m.heroes.filter(h => h.team === team)) {
      const b = document.createElement('button');
      b.className = 'hero' + (h.slot === m.focus ? ' me' : '');
      b.setAttribute('aria-label', h.dname);
      b.innerHTML = `<img src="${ASSET}/icons/${h.short}_p.webp" alt=""><span class="lv"></span><span class="hp"><i></i></span><span class="mp"><i></i></span>`;
      b.onclick = () => select(app.sel === h.slot ? null : h.slot);
      row.appendChild(b); stripEls[h.slot] = b;
    }
    strip.appendChild(row);
  }
}

let tab = 'feed';
function buildTabs() {
  for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => {
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    lastTabKey = ''; renderTab();
  };
}

function bname(n) {
  const mm = /(good|bad)guys_(tower(\d)_(top|mid|bot)|(melee|range)_rax_(top|mid|bot)|fort)/.exec(n);
  if (!mm) return n.replace(/^npc_dota_/, '').replace(/_/g, ' ');
  const side = mm[1] === 'good' ? 'Radiant' : 'Dire';
  if (mm[2] === 'fort') return `${side} Ancient`;
  if (mm[3]) return `${side} T${mm[3]} ${mm[4]}`;
  return `${side} ${mm[5]} rax ${mm[6]}`;
}

function feedItems(t) {
  const out = [];
  for (let i = m.events.length - 1; i >= 0 && out.length < 40; i--) {
    const e = m.events[i];
    if (e.t > t) continue;
    if (e.type === 'kill' && !(e.extra || '').includes('reincarnated')) {
      const killer = e.hero >= 0 ? icon(e.hero) : `<span class="unit">${(e.name || '').replace(/^npc_dota_/, '').replace(/_/g, ' ')}</span>`;
      out.push({ e, cls: e.team === 2 ? 'k r' : 'k d', html: `${killer}<span class="verb">killed</span>${icon(e.target)}<span class="txt">${heroName(e.target)}</span>` });
    } else if (e.type === 'building_kill') {
      out.push({ e, cls: 'b', html: `<span class="badge">TOWER</span><span class="txt">${bname(e.name)} destroyed${e.hero >= 0 ? ` by ${heroName(e.hero)}` : ''}</span>` });
    } else if (e.type === 'roshan_kill') {
      out.push({ e, cls: 'o', html: `<span class="badge rosh">ROSHAN</span><span class="txt">${e.team === 2 ? 'Radiant' : 'Dire'} killed Roshan${e.hero >= 0 ? ` (${heroName(e.hero)})` : ''}</span>` });
    } else if (e.type === 'aegis_pickup') {
      out.push({ e, cls: 'o', html: `<span class="badge rosh">AEGIS</span><span class="txt">${heroName(e.hero)} took the Aegis</span>` });
    } else if (e.type === 'tormentor_kill') {
      out.push({ e, cls: 'o', html: `<span class="badge">TORMENTOR</span><span class="txt">${e.team === 2 ? 'Radiant' : 'Dire'} killed a Tormentor</span>` });
    } else if (e.type === 'ability' && m.names[e.name]?.big) {
      out.push({ e, cls: 'u', html: `${icon(e.hero)}<img class="ab" src="${ASSET}/icons/ab/${e.name}.webp" alt="" loading="lazy"><span class="txt">${m.name(e.name)}${e.target >= 0 && e.target !== e.hero ? ` on ${heroName(e.target)}` : ''}</span>` });
    }
  }
  return out;
}

let lastTabKey = '';
function renderTab() {
  $('#card').hidden = true; $('#tabbody').hidden = false; $('#tabs').hidden = false;
  const t = app.t;
  const body = $('#tabbody');
  if (tab === 'feed') {
    const items = feedItems(t);
    const key = 'feed' + items.length + (items[0]?.e.t ?? '');
    if (key === lastTabKey) return; lastTabKey = key;
    body.innerHTML = items.length ? items.map((it, i) => `<button class="ev ${it.cls}" data-i="${i}"><time>${clock(it.e.t)}</time>${it.html}</button>`).join('') : '<p class="empty">Nothing yet. Press play.</p>';
    body.querySelectorAll('.ev').forEach(b => (b.onclick = () => { const e = items[+b.dataset.i].e; jumpTo(e); }));
    body.querySelectorAll('img').forEach(img => (img.onerror = () => (img.style.visibility = 'hidden')));
  } else if (tab === 'fights') {
    const cur = m.fights.findIndex(f => t >= f.t0 && t <= f.t1);
    const key = 'fights' + cur;
    if (key === lastTabKey) return; lastTabKey = key;
    body.innerHTML = m.fights.map((f, i) => `<button class="fight${i === cur ? ' cur' : ''}${f.t0 > t ? ' future' : ''}" data-i="${i}"><time>${clock(f.t0 + 8)}</time><span class="n">${f.n === 1 ? "Pick-off" : `${f.n} kills`}</span><span class="split"><b class="r">${f.rk}</b><b class="d">${f.dk}</b></span><span class="loc">${where(f.x, f.y)}</span><span class="go">${app.view === '3d' ? '3D' : '▶'}</span></button>`).join('');
    body.querySelectorAll('.fight').forEach(b => (b.onclick = () => openFight(m.fights[+b.dataset.i])));
    const el = body.querySelector('.cur'); if (el) el.scrollIntoView({ block: 'nearest' });
  } else {
    const key = 'board' + Math.floor(t) ;
    if (key === lastTabKey) return; lastTabKey = key;
    const rows = team => m.heroes.filter(h => h.team === team).map(h => {
      const s = app.state[h.slot], [k, d, a] = m.kda(h.slot, t);
      return `<button class="brow${h.slot === m.focus ? ' me' : ''}" data-s="${h.slot}">${icon(h.slot)}<span class="nm"><b>${h.dname}</b><small>${h.persona ?? ''}</small></span><span class="lvl">${s.level}</span><span class="kda">${k}/${d}/${a}</span><span class="nw">${(s.nw / 1000).toFixed(1)}k</span></button>`;
    }).join('');
    const od = m.od || {};
    body.innerHTML = `<div class="minfo"><span>Match ${m.id}${od.lobby_type === 7 ? ' · Ranked' : ''} · ${od.radiant_win ? '<b class="r">Radiant</b>' : '<b class="d">Dire</b>'} won · ${clock(m.end)}</span><form id="openm"><input inputmode="numeric" pattern="[0-9]*" placeholder="Match ID" aria-label="match id" value=""><button class="chip">Open</button></form></div><div id="mlist"></div><div class="bhead"><span>Hero</span><span>Lvl</span><span>K/D/A</span><span>NW</span></div><h4 class="r">Radiant</h4>${rows(2)}<h4 class="d">Dire</h4>${rows(3)}`;
    body.querySelectorAll('.brow').forEach(b => (b.onclick = () => select(+b.dataset.s)));
    body.querySelector('#openm').onsubmit = ev => { ev.preventDefault(); const v = ev.target.querySelector('input').value.trim(); if (/^\d{6,12}$/.test(v)) location.search = `?m=${v}`; };
    matchList().then(list => { const el = body.querySelector('#mlist'); if (el && list.length > 1) el.innerHTML = list.map(x => `<a class="mchip${x.id === m.id ? ' on' : ''}" href="?m=${x.id}">${x.label}</a>`).join(''); });
  }
}

let mlist = null;
function matchList() { return (mlist ||= fetch(`${ASSET}/m/index.json`).then(r => (r.ok ? r.json() : [])).catch(() => [])); }

let cardKey = '';
function renderCard() {
  const slot = app.sel, h = m.heroes[slot], s = app.state[slot], t = app.t;
  $('#tabbody').hidden = true; $('#tabs').hidden = true;
  const card = $('#card'); card.hidden = false;
  const [k, d, a] = m.kda(slot, t);
  const items = m.items(slot, t);
  const casts = [];
  for (let i = app.castIdx - 1; i >= 0 && casts.length < 8; i--) if (m.casts[i].hero === slot) casts.push(m.casts[i]);
  const key = [slot, Math.round(s.hp / 20), Math.round(s.mana / 20), s.level, s.alive, k, d, a, items.join(), casts[0]?.t, app.follow, app.view].join('|');
  if (key === cardKey) return; cardKey = key;
  const it = i => (items[i] ? `<img src="${ASSET}/icons/it/${items[i]}.webp" alt="${items[i]}" title="${m.name(items[i])}" loading="lazy">` : '<span></span>');
  card.innerHTML = `
    <div class="chead ${h.team === 2 ? 'r' : 'd'}">
      <img class="port" src="${ASSET}/icons/${h.short}_p.webp" alt="">
      <div class="who"><b>${h.dname}</b><small>${h.persona ?? ''} · Lvl ${s.level} · ${k}/${d}/${a} · ${(s.nw / 1000).toFixed(1)}k</small></div>
      <button class="x" aria-label="close">✕</button>
    </div>
    <div class="bars"><span class="hpb"><i style="width:${s.maxhp ? (100 * s.hp) / s.maxhp : 0}%"></i><em>${s.alive ? `${s.hp} / ${s.maxhp}` : 'dead'}</em></span><span class="mpb"><i style="width:${s.maxmana ? (100 * s.mana) / s.maxmana : 0}%"></i><em>${s.mana} / ${s.maxmana}</em></span></div>
    <div class="items">${[0, 1, 2, 3, 4, 5].map(it).join('')}<span class="nt">${it(10)}</span></div>
    <div class="acts">
      <button class="chip" id="cfollow">${app.follow === slot ? 'Following' : 'Follow'}</button>
      <button class="chip accent" id="c3d">${app.view === '3d' ? 'Camera here' : 'See in 3D'}</button>
    </div>
    <div class="casts">${casts.map((c, i) => `<button class="cast" data-i="${i}"><time>${clock(c.t)}</time><img src="${ASSET}/icons/${c.type === 'ability' ? 'ab' : 'it'}/${c.name}.webp" alt="" loading="lazy"><span>${m.name(c.name)}${c.target >= 0 && c.target !== slot ? ` → ${heroName(c.target)}` : ''}</span></button>`).join('') || '<p class="empty">No casts yet.</p>'}</div>`;
  card.querySelector('.x').onclick = () => select(null);
  card.querySelector('#cfollow').onclick = () => { app.follow = app.follow === slot ? null : slot; cardKey = ''; syncFollowBtn(); };
  card.querySelector('#c3d').onclick = () => { setView('3d').then(() => v3d?.focus(s.x, s.y, 16)); app.follow = slot; syncFollowBtn(); };
  card.querySelectorAll('.cast').forEach(b => (b.onclick = () => { seek(casts[+b.dataset.i].t - 1.5); setPlaying(true); }));
  for (const img of card.querySelectorAll('img')) img.onerror = () => (img.style.visibility = 'hidden');
}

function select(slot) {
  app.sel = slot; cardKey = ''; lastTabKey = '';
  if (slot == null) { app.follow = null; }
  syncFollowBtn(); updateUI(); map.dirty = true;
}
function unfollow() { if (app.follow != null) { app.follow = null; syncFollowBtn(); cardKey = ''; } }
function syncFollowBtn() {
  const b = $('#followbtn');
  b.hidden = app.sel == null;
  b.textContent = app.follow != null ? 'Following' : 'Follow';
  b.classList.toggle('accent', app.follow != null);
}

function seek(t) { app.t = Math.max(-90, Math.min(m.end, t)); tick(); updateUI(); }
function jumpTo(e) {
  seek(e.t - 4);
  const p = e.x != null && e.x !== 0 ? { x: e.x, y: e.y } : e.hero >= 0 ? app.state[e.hero] : null;
  if (p) { if (app.view === '2d') map.focus(p.x, p.y, 3); else v3d?.focus(p.x, p.y, 30); }
  setPlaying(true);
}
function openFight(f) {
  seek(f.t0); unfollow();
  if (app.view === '2d') map.focus(f.x, f.y, 3.2); else v3d?.focus(f.x, f.y, 34);
  setPlaying(true);
  toast(`${clock(f.t0 + 8)} · ${f.n} ${f.n === 1 ? 'kill' : 'kills'} · ${where(f.x, f.y)}`);
}

function setPlaying(p) {
  app.playing = p;
  $('#playic').innerHTML = p ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  $('#play').setAttribute('aria-label', p ? 'pause' : 'play');
  if (!p) history.replaceState(null, '', `?m=${MATCH}&t=${Math.round(app.t)}`);
}

let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), 2200);
}

async function setView(v) {
  if (v === app.view) return;
  document.querySelectorAll('#viewseg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === '3d') {
    $('#three').hidden = false; $('#map').hidden = true; app.view = '3d';
    if (!v3d) {
      $('#load3d').hidden = false;
      v3dLoading ||= import('./view3d.js').then(async mod => {
        v3d = new mod.View3D($('#three'), m, app);
        await v3d.ready;
        v3d.focus(map.cx, map.cy, 40);
      });
      await v3dLoading;
    } else v3d.focus(map.cx, map.cy, v3d.camera.position.distanceTo(v3d.controls.target));
  } else {
    if (v3d) { const c = v3d.centre(); map.cx = c.x; map.cy = c.y; }
    $('#three').hidden = true; $('#map').hidden = false; app.view = '2d'; map.resize(); map.dirty = true;
  }
  lastTabKey = ''; cardKey = '';
}
app.onModelLoaded = (n, total) => {
  const el = $('#load3d');
  el.querySelector('i').style.width = `${(100 * n) / total}%`;
  el.querySelector('span').textContent = `Loading heroes ${n}/${total}`;
  if (n >= total) setTimeout(() => (el.hidden = true), 400);
};

// ---------- timeline ----------
const tl = { c: null, ctx: null, w: 0, h: 0, t0: -90 };
function drawTimeline() {
  if (!tl.c) {
    tl.c = $('#timeline'); tl.ctx = tl.c.getContext('2d');
    const size = () => { const r = tl.c.getBoundingClientRect(); tl.w = r.width; tl.h = r.height; const d = Math.min(2, devicePixelRatio || 1); tl.c.width = r.width * d; tl.c.height = r.height * d; tl.ctx.setTransform(d, 0, 0, d, 0, 0); tl.bg = null; };
    size(); new ResizeObserver(size).observe(tl.c);
    let drag = false, was = false;
    const at = e => { const r = tl.c.getBoundingClientRect(); return tl.t0 + ((e.clientX - r.left - 12) / (tl.w - 24)) * (m.end - tl.t0); };
    tl.c.addEventListener('pointerdown', e => { drag = true; was = app.playing; setPlaying(false); tl.c.setPointerCapture(e.pointerId); seek(at(e)); });
    tl.c.addEventListener('pointermove', e => { if (drag) seek(at(e)); });
    const up = () => { if (drag) { drag = false; if (was) setPlaying(true); } };
    tl.c.addEventListener('pointerup', up); tl.c.addEventListener('pointercancel', up);
  }
  const { ctx, w, h } = tl;
  const X = t => 12 + ((t - tl.t0) / (m.end - tl.t0)) * (w - 24);
  if (!tl.bg) {
    // static layer: track, night bands, fights, kills, objectives
    const off = document.createElement('canvas'); off.width = tl.c.width; off.height = tl.c.height;
    const o = off.getContext('2d'); const d = tl.c.width / w; o.scale(d, d);
    const mid = h / 2;
    for (let s = 300; s < m.end; s += 600) { o.fillStyle = 'rgba(70,90,160,0.13)'; o.fillRect(X(s), 4, X(Math.min(m.end, s + 300)) - X(s), h - 8); }
    o.fillStyle = 'rgba(255,255,255,0.12)'; o.fillRect(12, mid - 1, w - 24, 2);
    for (const f of m.fights) if (f.n >= 2) { o.fillStyle = 'rgba(255,200,80,0.20)'; o.fillRect(X(f.t0 + 6), 5, Math.max(3, X(f.t1 - 2) - X(f.t0 + 6)), h - 10); }
    for (const k of m.kills) { o.fillStyle = COL[k.team]; const x = X(k.t); if (k.team === 2) o.fillRect(x - 1, mid - 13, 2, 11); else o.fillRect(x - 1, mid + 2, 2, 11); }
    for (const e of m.events) {
      if (e.type === 'building_kill') { o.fillStyle = e.team === 2 ? COL[2] : COL[3]; const x = X(e.t); o.fillRect(x - 2.5, e.team === 2 ? 2 : h - 7, 5, 5); }
      if (e.type === 'roshan_kill') { o.fillStyle = '#e8a33c'; o.beginPath(); o.arc(X(e.t), mid, 4.5, 0, 7); o.fill(); }
    }
    tl.bg = off;
  }
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(tl.bg, 0, 0, w, h);
  const x = X(app.t);
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(12, 0, x - 12, h);
  ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, 0, 2, h);
  ctx.beginPath(); ctx.arc(x, h / 2, 6, 0, 7); ctx.fill();
}

// ---------- controls ----------
function bindControls() {
  $('#play').onclick = () => { if (app.t >= m.end) seek(-90); setPlaying(!app.playing); };
  $('#back10').onclick = () => seek(app.t - 10);
  $('#fwd10').onclick = () => seek(app.t + 10);
  $('#nextf').onclick = () => { const f = m.fights.find(f => f.n >= 2 && f.t0 > app.t + 1); if (f) openFight(f); else toast('No more fights'); };
  $('#prevf').onclick = () => { const f = [...m.fights].reverse().find(f => f.n >= 2 && f.t0 < app.t - 3); if (f) openFight(f); else toast('No earlier fights'); };
  $('#speed').onclick = () => {
    app.speed = SPEEDS[(SPEEDS.indexOf(app.speed) + 1) % SPEEDS.length];
    $('#speed').textContent = `${app.speed}×`;
  };
  $('#fogbtn').onclick = () => {
    app.fogTeam = app.fogTeam === 0 ? 2 : app.fogTeam === 2 ? 3 : 0;
    $('#fogbtn').textContent = `Fog: ${app.fogTeam === 2 ? 'Radiant' : app.fogTeam === 3 ? 'Dire' : 'off'}`;
    $('#fogbtn').classList.toggle('accent', !!app.fogTeam);
    fogAt = -1e9; tick(); map.dirty = true;
    if (app.fogTeam) toast('Fog is approximate: vision radius + high ground, no trees');
  };
  $('#followbtn').onclick = () => { if (app.sel == null) return; app.follow = app.follow == null ? app.sel : null; syncFollowBtn(); cardKey = ''; };
  document.querySelectorAll('#viewseg button').forEach(b => (b.onclick = () => setView(b.dataset.v)));
  document.addEventListener('keydown', e => {
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!app.playing); }
    if (e.code === 'ArrowRight') seek(app.t + 5);
    if (e.code === 'ArrowLeft') seek(app.t - 5);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPlaying(false); });
  // test hooks for screenshots
  window.__replay = { app, seek, setView, select, setPlaying, openFight, get m() { return m; }, get v3d() { return v3d; } };
}

boot();
