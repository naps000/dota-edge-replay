// Whole-match 3D view. Loaded on demand (three.js is not in the first-load bundle).
// Terrain = the 2D backdrop draped over the map's elevation grid; heroes = real Dota models
// (lightened copies), everything else is simple low-poly stand-ins.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { ASSET, inflate } from './data.js';
import { MAP, toU, toV, GRID, FOG, fogGrid, visible, elev, loadElevation, loadTrees } from './world.js';

const S = 1 / 100;            // world units -> scene units
const MODEL_K = (1 / 0.0254) * S * 1.5;
const LV = 1.28;              // one height level (128 world units)
const TEAMC = { 2: 0x5fd38d, 3: 0xff5a4e };
const HERO_H = 2.9;           // scene units; a bit taller than life so heroes read on a phone

let heights = null; // smoothed levels at grid cell centres
function buildHeights() {
  const { w, h } = GRID;
  const lv = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lv[i] = elev[i] === 255 ? 3 : Math.min(elev[i], 6);
  heights = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const wgt = dx === 0 && dy === 0 ? 4 : 1; s += lv[yy * w + xx] * wgt; n += wgt;
    }
    heights[y * w + x] = s / n;
  }
}
export function groundY(x, y) {
  if (!heights) return 0;
  const gx = (x - GRID.minX) / GRID.edge - 0.5, gy = (y - GRID.minY) / GRID.edge - 0.5;
  const x0 = Math.max(0, Math.min(GRID.w - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(GRID.h - 2, Math.floor(gy)));
  const fx = Math.min(1, Math.max(0, gx - x0)), fy = Math.min(1, Math.max(0, gy - y0));
  const H = (i, j) => heights[j * GRID.w + i];
  const a = H(x0, y0) * (1 - fx) + H(x0 + 1, y0) * fx, b = H(x0, y0 + 1) * (1 - fx) + H(x0 + 1, y0 + 1) * fx;
  return (a * (1 - fy) + b * fy) * LV;
}

function labelTexture(text, bg, fg) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = '600 30px system-ui, sans-serif';
  const w = Math.ceil(ctx.measureText(text).width) + 28;
  c.width = w; c.height = 44;
  ctx.font = '600 30px system-ui, sans-serif';
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, w, 44, 22); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.fillText(text, w / 2, 23);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
  return { tx, aspect: w / 44 };
}

export class View3D {
  constructor(container, match, app) {
    this.m = match; this.app = app; this.el = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f14);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 600);
    this.controls = new MapControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 5, maxDistance: 230, maxPolarAngle: 1.15, screenSpacePanning: false, zoomToCursor: true });
    this.controls.addEventListener('start', () => app.unfollow());
    this.hemi = new THREE.HemisphereLight(0xe6efff, 0x3a2e22, 1.6);
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.0); this.sun.position.set(-30, 60, 25);
    this.scene.add(this.hemi, this.sun);
    this.heroes = {};
    this.effects = new Map();
    this.labelCache = new Map();
    this.ready = this.build();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    this.bindPick();
  }

  resize() {
    const r = this.el.getBoundingClientRect();
    if (!r.width) return;
    this.renderer.setSize(r.width, r.height, false);
    this.renderer.domElement.style.width = r.width + 'px'; this.renderer.domElement.style.height = r.height + 'px';
    this.camera.aspect = r.width / r.height; this.camera.updateProjectionMatrix();
  }

  async build() {
    await loadElevation(); buildHeights();
    this.buildTerrain();
    this.buildTrees(await loadTrees());
    this.buildBuildings();
    this.buildUnits();
    this.buildHeroes();
    this.built = true;
  }

  buildTerrain() {
    const nx = 160, ny = 164;
    const x0 = GRID.minX, y0 = GRID.minY, W = GRID.w * GRID.edge, H = GRID.h * GRID.edge;
    const geo = new THREE.PlaneGeometry(1, 1, nx, ny);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const fx = pos.getX(i) + 0.5, fy = pos.getY(i) + 0.5;
      const x = x0 + fx * W, y = y0 + fy * H;
      pos.setXYZ(i, x * S, groundY(x, y), -y * S);
      uv.setXY(i, toU(x), 1 - toV(y));
    }
    geo.computeVertexNormals();
    const loader = new THREE.TextureLoader();
    const tex = loader.load(`${ASSET}/map-1024.webp`);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    this.fogTex = new THREE.DataTexture(fogGrid[2], FOG.n, FOG.n, THREE.RedFormat, THREE.UnsignedByteType);
    this.fogTex.magFilter = this.fogTex.minFilter = THREE.LinearFilter;
    this.terrainMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, fogTex: { value: this.fogTex }, fogOn: { value: 0 }, night: { value: 0 } },
      vertexShader: `
        varying vec2 vUv; varying vec2 vFog; varying vec3 vN;
        void main() {
          vUv = uv; vN = normal;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vFog = vec2((wp.x * 100.0 - ${FOG.min.toFixed(1)}) / ${FOG.size.toFixed(1)}, (-wp.z * 100.0 - ${FOG.min.toFixed(1)}) / ${FOG.size.toFixed(1)});
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform sampler2D fogTex; uniform float fogOn; uniform float night;
        varying vec2 vUv; varying vec2 vFog; varying vec3 vN;
        void main() {
          vec3 c = texture2D(map, vUv).rgb;
          float l = 0.78 + 0.45 * max(dot(normalize(vN), normalize(vec3(-0.35, 1.0, 0.3))) - 0.85, 0.0) * 4.0;
          c *= l;
          if (fogOn > 0.5) { float v = texture2D(fogTex, vFog).r; c *= mix(0.30, 1.0, v); }
          c = mix(c, c * vec3(0.55, 0.65, 0.95), night);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.terrain = new THREE.Mesh(geo, this.terrainMat);
    this.scene.add(this.terrain);
    // swap in the sharper backdrop once the low one is up
    setTimeout(() => loader.load(`${ASSET}/map-2048.webp`, t2 => { t2.colorSpace = THREE.SRGBColorSpace; t2.anisotropy = 4; this.terrainMat.uniforms.map.value = t2; }), 1500);
  }

  buildTrees(tr) {
    const n = tr.length / 2;
    const geo = new THREE.ConeGeometry(0.5, 2.3, 6, 1); geo.translate(0, 1.25, 0);
    const mat = new THREE.MeshLambertMaterial({ color: 0x2f5a2c });
    const im = new THREE.InstancedMesh(geo, mat, n);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const x = tr[2 * i], y = tr[2 * i + 1];
      const k = 0.8 + ((x * 7 + y * 13) % 40 + 40) % 40 / 100;
      p.set(x * S, groundY(x, y), -y * S); sc.set(k, k, k);
      mtx.compose(p, q, sc); im.setMatrixAt(i, mtx);
      im.setColorAt(i, col.setHSL(0.29 + (k - 1) * 0.2, 0.42, 0.2 + (k - 0.8) * 0.3));
    }
    this.scene.add(im);
  }

  buildBuildings() {
    this.bmesh = [];
    const geos = {
      tower: new THREE.CylinderGeometry(0.42, 0.75, 3.4, 6).translate(0, 1.7, 0),
      barracks: new THREE.BoxGeometry(1.7, 1.1, 1.7).translate(0, 0.55, 0),
      ancient: new THREE.CylinderGeometry(1.3, 2.3, 4.2, 8).translate(0, 2.1, 0),
      filler: new THREE.BoxGeometry(0.9, 0.7, 0.9).translate(0, 0.35, 0),
      outpost: new THREE.CylinderGeometry(0.5, 0.9, 2.2, 5).translate(0, 1.1, 0),
    };
    for (const b of this.m.buildings) {
      const g = geos[b.kind]; if (!g) continue;
      const mat = new THREE.MeshLambertMaterial({ color: b.team === 2 ? 0x9fd9a8 : b.team === 3 ? 0xd98f84 : 0xbbbbbb });
      const mesh = new THREE.Mesh(g, mat);
      mesh.position.set(b.x * S, groundY(b.x, b.y), -b.y * S);
      if (b.team === 2 || b.team === 3) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(b.kind === 'ancient' ? 0.9 : 0.36, 10, 8), new THREE.MeshBasicMaterial({ color: TEAMC[b.team] }));
        cap.position.y = b.kind === 'tower' ? 3.6 : b.kind === 'ancient' ? 4.5 : 1.3; mesh.add(cap);
      }
      this.scene.add(mesh); this.bmesh.push([b, mesh]);
    }
  }

  buildUnits() {
    const geo = new THREE.IcosahedronGeometry(0.32, 0); geo.translate(0, 0.32, 0);
    this.creepMesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial(), 700);
    this.creepMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.creepMesh.count = 0; this.scene.add(this.creepMesh);
    this.rosh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1).translate(0, 1.1, 0), new THREE.MeshLambertMaterial({ color: 0xc98a3a }));
    this.scene.add(this.rosh);
    const wg = new THREE.ConeGeometry(0.22, 1.1, 5).translate(0, 0.55, 0);
    this.wardMesh = new THREE.InstancedMesh(wg, new THREE.MeshBasicMaterial(), 80);
    this.wardMesh.count = 0; this.scene.add(this.wardMesh);
    this.ringGeo = new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2);
  }

  buildHeroes() {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    this.loaded = 0;
    for (const h of this.m.heroes) {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.9, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: TEAMC[h.team], transparent: true, opacity: 0.9, depthWrite: false }));
      ring.position.y = 0.06; g.add(ring);
      const ph = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.2, 4, 8).translate(0, 1.0, 0), new THREE.MeshLambertMaterial({ color: TEAMC[h.team] }));
      g.add(ph);
      const pick = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 3.2, 8).translate(0, 1.6, 0), new THREE.MeshBasicMaterial({ visible: false }));
      pick.userData.slot = h.slot; g.add(pick);
      // hp bar
      const c = document.createElement('canvas'); c.width = 64; c.height = 10;
      const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
      const bar = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false }));
      bar.scale.set(1.9, 0.3, 1); bar.position.y = HERO_H + 0.6; bar.renderOrder = 10; g.add(bar);
      const holder = new THREE.Group(); g.add(holder);
      this.scene.add(g);
      const H = this.heroes[h.slot] = { g, ring, ph, pick, bar, barCtx: c.getContext('2d'), barTx: tx, lastPct: -1, holder, mixer: null, actions: {}, cur: null, hero: h };
      // models are stored gzip'd (meshopt data shrinks another ~60% that way); inflate, then parse
      const onErr = err => { console.warn('model', h.short, err); this.loaded++; this.app.onModelLoaded?.(this.loaded, this.m.heroes.length); };
      fetch(`${ASSET}/models/${h.short}.glbz`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then(inflate).then(u8 => loader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), '', gltf => {
        const root = gltf.scene;
        root.traverse(o => { if (o.isMesh) { o.frustumCulled = false; if (o.material) { o.material.side = THREE.FrontSide; } } });
        // VRF exports in metres (1 Source unit = 1 inch); origin is between the feet.
        // MODEL_K turns that into scene units, ~1.5x life size so heroes read on a phone.
        root.scale.setScalar(MODEL_K);
        holder.add(root);
        H.model = root; ph.visible = false;
        H.mixer = new THREE.AnimationMixer(root);
        for (const clip of gltf.animations) H.actions[clip.name] = H.mixer.clipAction(clip);
        if (H.actions.die) { H.actions.die.setLoop(THREE.LoopOnce, 1); H.actions.die.clampWhenFinished = true; }
        for (const nm of ['attack', 'cast']) if (H.actions[nm]) H.actions[nm].setLoop(THREE.LoopRepeat);
        this.play(H, 'idle');
        this.loaded++; this.app.onModelLoaded?.(this.loaded, this.m.heroes.length);
      }, onErr)).catch(onErr);
    }
  }

  play(H, name) {
    if (!H.mixer) return;
    if (!H.actions[name]) name = name === 'cast' ? 'attack' : 'idle';
    if (H.cur === name) return;
    const next = H.actions[name]; if (!next) return;
    next.reset(); next.enabled = true;
    if (H.cur && H.actions[H.cur]) next.crossFadeFrom(H.actions[H.cur], name === 'die' ? 0.1 : 0.22, false);
    next.play(); H.cur = name;
  }

  bindPick() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || performance.now() - down.t > 400) { down = null; return; }
      down = null;
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, this.camera);
      const hits = rc.intersectObjects(Object.values(this.heroes).filter(H => H.g.visible).map(H => H.pick), false);
      this.app.select(hits.length ? hits[0].object.userData.slot : null);
    });
  }

  focus(x, y, dist = 26) {
    const tgt = new THREE.Vector3(x * S, groundY(x, y), -y * S);
    const off = this.camera.position.clone().sub(this.controls.target);
    if (off.length() < 1 || this.first !== true) { off.set(0, dist * 0.82, dist * 0.57); this.first = true; }
    else off.setLength(dist);
    this.controls.target.copy(tgt); this.camera.position.copy(tgt).add(off); this.controls.update();
  }
  centre() { const t = this.controls.target; return { x: t.x / S, y: -t.z / S }; }

  drawBar(H, pct, team) {
    if (Math.abs(pct - H.lastPct) < 0.01) return;
    H.lastPct = pct;
    const c = H.barCtx;
    c.clearRect(0, 0, 64, 10); c.fillStyle = 'rgba(0,0,0,0.75)'; c.fillRect(0, 0, 64, 10);
    c.fillStyle = team === 2 ? '#5fd38d' : '#ff5a4e'; c.fillRect(1, 1, 62 * pct, 8);
    H.barTx.needsUpdate = true;
  }

  effect(i, e, t) {
    let fx = this.effects.get(i);
    const m = this.m, H = this.heroes[e.hero]; if (!H) return;
    const nm = m.names[e.name] || {};
    if (!fx) {
      const team = m.heroes[e.hero].team;
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: nm.big ? 0xc77dff : TEAMC[team], transparent: true, depthWrite: false }));
      const key = (nm.n || e.name) + (e.type === 'item_use' ? '|i' : nm.big ? '|b' : '');
      let L = this.labelCache.get(key);
      if (!L) { L = labelTexture(nm.n || e.name, e.type === 'item_use' ? 'rgba(30,30,34,0.88)' : nm.big ? 'rgba(120,40,160,0.92)' : 'rgba(16,20,28,0.88)', e.type === 'item_use' ? '#e2cf8f' : '#fff'); this.labelCache.set(key, L); }
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: L.tx, depthTest: false, transparent: true }));
      const hgt = nm.big ? 0.62 : 0.48; label.scale.set(hgt * L.aspect, hgt, 1); label.renderOrder = 12;
      let line = null;
      if (e.target >= 0 && e.target !== e.hero) {
        line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: TEAMC[team], transparent: true }));
        this.scene.add(line);
      }
      if (e.type === 'ability') this.scene.add(ring);
      this.scene.add(label);
      fx = { ring, label, line, r: (nm.r || 260) * S, item: e.type === 'item_use' };
      this.effects.set(i, fx);
    }
    const a = 1 - (t - e.t) / 1.6;
    const p = H.g.position;
    fx.ring.position.set(p.x, p.y + 0.08, p.z);
    fx.ring.scale.setScalar(fx.r * (0.55 + 0.45 * (1 - a)));
    fx.ring.material.opacity = a * 0.9;
    fx.label.position.set(p.x, p.y + HERO_H + 1.2 + (1 - a) * 0.8 + (fx.item ? 0.55 : 0), p.z);
    fx.label.material.opacity = Math.min(1, a * 1.8);
    if (fx.line) {
      const q = this.heroes[e.target].g.position;
      fx.line.geometry.attributes.position.setXYZ(0, p.x, p.y + 1.2, p.z);
      fx.line.geometry.attributes.position.setXYZ(1, q.x, q.y + 1.2, q.z);
      fx.line.geometry.attributes.position.needsUpdate = true;
      fx.line.material.opacity = a;
    }
    fx.seen = true;
  }

  update(t, dtReal, playing, speed) {
    if (!this.built) return;
    const m = this.m, app = this.app, fogTeam = app.fogTeam;
    const seen = (team, x, y) => !fogTeam || team === fogTeam || visible(fogTeam, x, y);
    // fog + time of day
    this.terrainMat.uniforms.fogOn.value = fogTeam ? 1 : 0;
    if (fogTeam && this.fogTeamShown !== app.fogStamp) { this.fogTex.image.data = fogGrid[fogTeam]; this.fogTex.needsUpdate = true; this.fogTeamShown = app.fogStamp; }
    const night = m.isDay(t) ? 0 : 1;
    const u = this.terrainMat.uniforms.night; u.value += (night - u.value) * Math.min(1, dtReal * 3);
    this.hemi.intensity = 1.6 - 0.6 * u.value; this.sun.intensity = 2.0 - 1.2 * u.value;
    // buildings
    for (const [b, mesh] of this.bmesh) mesh.visible = m.buildingAlive(b, t);
    // creeps, roshan
    let n = 0; const mtx = new THREE.Matrix4(), col = new THREE.Color();
    this.rosh.visible = false;
    m.creepsAt(t, (c, x, y, hp) => {
      if (c.kind === 'roshan') { if (hp > 0) { this.rosh.visible = true; this.rosh.position.set(x * S, groundY(x, y), -y * S); } return; }
      if (n >= 700 || !seen(c.team, x, y)) return;
      const k = c.kind === 'lane' ? 1 : 1.25;
      mtx.makeScale(k, k, k).setPosition(x * S, groundY(x, y), -y * S);
      this.creepMesh.setMatrixAt(n, mtx);
      this.creepMesh.setColorAt(n, col.set(c.team === 2 ? 0x7be0a0 : c.team === 3 ? 0xff7a6e : 0xbfa776));
      n++;
    });
    this.creepMesh.count = n; this.creepMesh.instanceMatrix.needsUpdate = true;
    if (this.creepMesh.instanceColor) this.creepMesh.instanceColor.needsUpdate = true;
    // wards
    let w = 0;
    for (const wd of m.wardsAt(t)) {
      if (w >= 80 || !seen(wd.team, wd.x, wd.y)) continue;
      mtx.makeTranslation(wd.x * S, groundY(wd.x, wd.y), -wd.y * S);
      this.wardMesh.setMatrixAt(w, mtx); this.wardMesh.setColorAt(w, col.set(wd.type === 'obs' ? 0xffd257 : 0x5bb7ff)); w++;
    }
    this.wardMesh.count = w; this.wardMesh.instanceMatrix.needsUpdate = true;
    if (this.wardMesh.instanceColor) this.wardMesh.instanceColor.needsUpdate = true;
    // heroes
    const animDt = playing ? dtReal * Math.min(speed, 2) : 0;
    for (const h of m.heroes) {
      const H = this.heroes[h.slot], s = app.state[h.slot];
      if (!s) continue;
      const vis = seen(h.team, s.x, s.y);
      H.g.visible = vis;
      H.g.position.set(s.x * S, groundY(s.x, s.y), -s.y * S);
      H.holder.rotation.y = Math.PI / 2 + (s.yaw * Math.PI) / 180; // models face +Z; yaw 0 = east
      H.ring.material.color.set(h.slot === app.sel ? 0xffffff : TEAMC[h.team]);
      H.bar.visible = s.alive;
      if (s.alive && s.maxhp) this.drawBar(H, s.hp / s.maxhp, h.team);
      // animation state (approximate: we know position, facing, casts and deaths, not attack frames)
      let want = 'idle';
      if (!s.alive) want = 'die';
      else if (app.lastCast[h.slot] != null && t - app.lastCast[h.slot] < 0.7) want = 'cast';
      else if (s.speed > 60) want = 'run';
      else if (app.nearEnemy[h.slot]) want = 'attack';
      this.play(H, want);
      if (H.mixer) H.mixer.update(want === 'die' ? (animDt || 5) : animDt);
      if (!s.alive && H.model) H.model.visible = t - (app.deathAt[h.slot] ?? -1e9) < 6; else if (H.model) H.model.visible = true;
    }
    // cast effects
    for (const fx of this.effects.values()) fx.seen = false;
    for (let i = app.castIdx - 1; i >= 0; i--) {
      const e = m.casts[i];
      if (t - e.t > 1.6) break;
      const s = app.state[e.hero];
      if (!s || !seen(m.heroes[e.hero].team, s.x, s.y)) continue;
      this.effect(i, e, t);
    }
    for (const [i, fx] of this.effects) {
      if (fx.seen) continue;
      this.scene.remove(fx.ring, fx.label); fx.ring.material.dispose(); fx.label.material.dispose();
      if (fx.line) { this.scene.remove(fx.line); fx.line.geometry.dispose(); fx.line.material.dispose(); }
      this.effects.delete(i);
    }
    // follow
    if (app.follow != null && app.state[app.follow]) {
      const s = app.state[app.follow];
      const tgt = new THREE.Vector3(s.x * S, groundY(s.x, s.y), -s.y * S);
      const d = tgt.sub(this.controls.target).multiplyScalar(Math.min(1, dtReal * 5));
      this.controls.target.add(d); this.camera.position.add(d);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
