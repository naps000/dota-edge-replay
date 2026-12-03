"use client";

// The replay in 3D: the map backdrop draped over the real ground levels, trees that fall and regrow, buildings,
// creeps, wards and the ten heroes, with the same clock and selection as the 2D map. three.js is loaded only when
// this view is opened. Shapes are our own simple low-poly stand-ins; hero portraits are ordinary page images
// floated over the scene, so no game models or textures are copied onto this site.
import { useEffect, useRef } from "react";
import type * as T from "three";
import { CreepKind, type MatchData } from "@/lib/types";
import { heroAt, idxAt } from "@/lib/timeline";
import { isNight, type Smoke } from "@/lib/study";
import { TEAM_COLOR, heroIcon, heroShort } from "@/lib/dota";
import type { Backdrop } from "@/lib/maps";
import { type World, computeVision, invisibleAt, level, newVision, revealed, seenAt, treeLog, treesDown } from "@/lib/world";

const S = 1 / 100;          // world units -> scene units
const LV = 1.28;            // one ground level (128 world units)
const TOKEN_H = 2.6;        // how high a hero's portrait floats

export interface View3DProps {
  d: MatchData; world: World; backdrop: Backdrop | null; smokes: Smoke[];
  getT: () => number; getSel: () => number | null; getFollow: () => boolean; getVision: () => "off" | "radiant" | "dire";
  onSelect: (slot: number) => void;
}

export default function View3D(p: View3DProps) {
  const host = useRef<HTMLDivElement>(null), tags = useRef<HTMLDivElement>(null), props = useRef(p);
  props.current = p;

  useEffect(() => {
    const el = host.current, tagBox = tags.current;
    if (!el || !tagBox) return;
    let dead = false, raf = 0, cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { MapControls } = await import("three/examples/jsm/controls/MapControls.js");
      if (dead) return;
      const { d, world, backdrop } = props.current, g = world.grid;

      // smoothed ground heights at cell centres, and a lookup
      const lv = new Float32Array(g.w * g.h);
      for (let i = 0; i < lv.length; i++) lv[i] = world.elev[i] === 255 ? 3 : Math.min(world.elev[i], 6);
      const heights = new Float32Array(g.w * g.h);
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= g.w || yy >= g.h) continue; const wt = dx === 0 && dy === 0 ? 4 : 1; s += lv[yy * g.w + xx] * wt; n += wt; }
        heights[y * g.w + x] = s / n;
      }
      const groundY = (x: number, y: number) => {
        const gx = (x - g.minX) / g.edge - 0.5, gy = (y - g.minY) / g.edge - 0.5;
        const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(g.h - 2, Math.floor(gy))), fx = Math.min(1, Math.max(0, gx - x0)), fy = Math.min(1, Math.max(0, gy - y0));
        const H = (i: number, j: number) => heights[j * g.w + i];
        return ((H(x0, y0) * (1 - fx) + H(x0 + 1, y0) * fx) * (1 - fy) + (H(x0, y0 + 1) * (1 - fx) + H(x0 + 1, y0 + 1) * fx) * fy) * LV;
      };
      const at = (x: number, y: number, up = 0) => new THREE.Vector3(x * S, groundY(x, y) + up, -y * S);

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene(); scene.background = new THREE.Color(0x06080b);
      const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 700);
      camera.position.set(0, 150, 150);
      const controls = new MapControls(camera, renderer.domElement);
      Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 8, maxDistance: 260, maxPolarAngle: 1.2, screenSpacePanning: false, zoomToCursor: true });
      controls.target.set(0, 0, 0);
      scene.add(new THREE.HemisphereLight(0xe6efff, 0x3a2e22, 1.7));
      const sun = new THREE.DirectionalLight(0xfff1dc, 1.9); sun.position.set(-30, 60, 25); scene.add(sun);

      // ---- terrain: the backdrop on the height grid, dimmed where the chosen team cannot see ----
      const vis = newVision(world);
      const fogTex = new THREE.DataTexture(vis.seen as unknown as BufferSource, vis.w, vis.h, THREE.RedFormat, THREE.UnsignedByteType);
      fogTex.magFilter = fogTex.minFilter = THREE.LinearFilter; fogTex.needsUpdate = true;
      const W = g.w * g.edge, Hh = g.h * g.edge, geo = new THREE.PlaneGeometry(1, 1, 160, 164), pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = g.minX + (pos.getX(i) + 0.5) * W, y = g.minY + (pos.getY(i) + 0.5) * Hh;
        pos.setXYZ(i, x * S, groundY(x, y), -y * S);
        if (backdrop) uv.setXY(i, (x - backdrop.x0) / backdrop.w, (y - backdrop.y0) / backdrop.h);
      }
      geo.computeVertexNormals();
      const mapTex = backdrop ? new THREE.TextureLoader().load(backdrop.src) : null;
      if (mapTex) { mapTex.colorSpace = THREE.SRGBColorSpace; mapTex.anisotropy = 4; }
      const terrainMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: mapTex }, hasMap: { value: mapTex ? 1 : 0 }, fogTex: { value: fogTex }, fogOn: { value: 0 }, night: { value: 0 },
          org: { value: new THREE.Vector2(vis.minX, vis.minY) }, span: { value: new THREE.Vector2(vis.w * 128, vis.h * 128) } },
        vertexShader: `varying vec2 vUv; varying vec2 vFog; varying vec3 vN; uniform vec2 org; uniform vec2 span;
          void main() { vUv = uv; vN = normal; vec4 wp = modelMatrix * vec4(position, 1.0);
            vFog = vec2((wp.x * 100.0 - org.x) / span.x, (-wp.z * 100.0 - org.y) / span.y); gl_Position = projectionMatrix * viewMatrix * wp; }`,
        fragmentShader: `uniform sampler2D map; uniform sampler2D fogTex; uniform float fogOn; uniform float night; uniform float hasMap;
          varying vec2 vUv; varying vec2 vFog; varying vec3 vN;
          void main() { vec3 c = hasMap > 0.5 ? texture2D(map, vUv).rgb : vec3(0.16, 0.22, 0.18);
            if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) c = vec3(0.03, 0.04, 0.05);
            c *= 0.8 + 1.6 * max(dot(normalize(vN), normalize(vec3(-0.35, 1.0, 0.3))) - 0.85, 0.0);
            if (fogOn > 0.5) c *= mix(0.32, 1.0, texture2D(fogTex, vFog).r);
            c = mix(c, c * vec3(0.55, 0.65, 0.95), night); gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment> }`,
      });
      scene.add(new THREE.Mesh(geo, terrainMat));

      // ---- trees: one instanced cone each; a cut tree shrinks to nothing until it regrows ----
      const nTrees = world.trees.length / 2, treeGeo = new THREE.ConeGeometry(0.62, 2.3, 5); treeGeo.translate(0, 1.15, 0);
      const trees = new THREE.InstancedMesh(treeGeo, new THREE.MeshLambertMaterial({ flatShading: true }), nTrees), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
      const treePos: T.Vector3[] = [], treeScale: number[] = [];
      for (let i = 0; i < nTrees; i++) {
        const x = world.trees[i * 2], y = world.trees[i * 2 + 1], r = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
        treePos.push(at(x, y)); treeScale.push(0.7 + r * 0.4);
        const dire = x + y > 0; col.setHSL(dire ? 0.03 + r * 0.03 : 0.3 + r * 0.06, dire ? 0.3 : 0.45, dire ? 0.13 + r * 0.05 : 0.2 + r * 0.07); trees.setColorAt(i, col);   // dark red-brown on the Dire side, green on the Radiant side
        trees.setMatrixAt(i, m4.compose(treePos[i], q, new THREE.Vector3(treeScale[i], treeScale[i], treeScale[i])));
      }
      scene.add(trees);
      const log = treeLog(d, world), down = new Uint8Array(nTrees), wasDown = new Uint8Array(nTrees);

      // ---- buildings ----
      const teamCol = (t: number) => new THREE.Color(TEAM_COLOR[t] || "#999999"), stone = new THREE.MeshLambertMaterial({ color: 0x6f7780, flatShading: true });
      const buildings = d.static.filter((s) => s.kind === "tower" || s.kind === "barracks" || s.kind === "ancient").map((s) => {
        const grp = new THREE.Group(), glow = new THREE.MeshLambertMaterial({ color: teamCol(s.team), emissive: teamCol(s.team), emissiveIntensity: 0.45, flatShading: true });
        let gem: T.Mesh;
        if (s.kind === "tower") {
          const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.72, 3.0, 6), stone); body.position.y = 1.5;
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.45, 0.4, 6), stone); cap.position.y = 3.1;
          gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), glow); gem.position.y = 3.9; grp.add(body, cap, gem);
        } else if (s.kind === "barracks") {
          const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.0, 1.9), stone); body.position.y = 0.5;
          gem = new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.95, 4), glow); gem.position.y = 1.45; gem.rotation.y = Math.PI / 4; grp.add(body, gem);
        } else {
          const base = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.9, 1.1, 8), stone); base.position.y = 0.55;
          gem = new THREE.Mesh(new THREE.OctahedronGeometry(1.9), glow); gem.position.y = 3.2; gem.scale.y = 1.35; grp.add(base, gem);
        }
        grp.position.copy(at(s.x, s.y)); scene.add(grp);
        return { s, grp, gem };
      });

      // ---- creeps and wards: instanced ----
      const CREEP_MAX = 420, creepGeo = new THREE.ConeGeometry(0.28, 0.75, 5); creepGeo.translate(0, 0.38, 0);
      const creeps = new THREE.InstancedMesh(creepGeo, new THREE.MeshLambertMaterial({ flatShading: true }), CREEP_MAX); creeps.frustumCulled = false; scene.add(creeps);
      const creepCol = [new THREE.Color(0x78e696), new THREE.Color(0xff826e), new THREE.Color(0xf0c850), new THREE.Color(0xff7b72), new THREE.Color(0xd2a8ff)];
      const WARD_MAX = 80, wardGeo = new THREE.CylinderGeometry(0.1, 0.16, 1.1, 5); wardGeo.translate(0, 0.55, 0);
      const wards = new THREE.InstancedMesh(wardGeo, new THREE.MeshLambertMaterial({ emissive: 0x333333 }), WARD_MAX); wards.frustumCulled = false; scene.add(wards);
      const obsCol = new THREE.Color(0xf2cc60), senCol = new THREE.Color(0x58a6ff), one = new THREE.Vector3(1, 1, 1), v3 = new THREE.Vector3();

      // ---- heroes: a base and pillar in the scene, the portrait as a page element above it ----
      const heroes = d.heroes.map((h) => {
        const c = teamCol(h.team), grp = new THREE.Group();
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.22, 16), new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.35 })); base.position.y = 0.11;
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 3), new THREE.MeshLambertMaterial({ color: 0xffffff })); nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.14, 0.92);   // points the way the hero moves
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, TOKEN_H, 5), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.7 })); pole.position.y = TOKEN_H / 2;
        const veil = new THREE.Mesh(new THREE.SphereGeometry(1.25, 14, 10), new THREE.MeshBasicMaterial({ color: 0xc58bff, transparent: true, opacity: 0.22, depthWrite: false })); veil.position.y = 1.0; veil.visible = false;
        grp.add(base, nose, pole, veil); scene.add(grp);
        const tag = document.createElement("button"); tag.className = `tag3d ${h.team === 2 ? "rad" : "dire"}`; tag.title = heroShort(h.name);
        tag.innerHTML = `<img src="${heroIcon(h.name)}" alt="${heroShort(h.name)}" draggable="false"><i><u></u></i>`;
        tag.onclick = () => props.current.onSelect(h.slot); tagBox.appendChild(tag);
        return { h, grp, veil, tag, bar: tag.querySelector("u") as HTMLElement, last: new THREE.Vector3(), yaw: 0 };
      });

      // ---- casts: a ring where an ability landed, fading out ----
      const casts = d.events.filter((e) => e.type === "ability" && e.hero >= 0);
      const rings = Array.from({ length: 14 }, () => { const r = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 28), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })); r.rotation.x = -Math.PI / 2; r.visible = false; scene.add(r); return r; });

      const resize = () => { const r = el.getBoundingClientRect(); if (!r.width) return; renderer.setSize(r.width, r.height, false); renderer.domElement.style.width = r.width + "px"; renderer.domElement.style.height = r.height + "px"; camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); };
      resize(); const ro = new ResizeObserver(resize); ro.observe(el);

      let visT = -1e9, visTeam = 0, treeT = -1e9;
      const frame = () => {
        raf = requestAnimationFrame(frame);
        const P = props.current, t = P.getT(), sel = P.getSel(), vTeam = P.getVision() === "off" ? 0 : P.getVision() === "radiant" ? 2 : 3, rect = el.getBoundingClientRect();
        // trees
        if (log && Math.abs(t - treeT) > 0.4) {
          treeT = t; treesDown(log, world, t, down); let changed = false;
          for (let i = 0; i < nTrees; i++) if (down[i] !== wasDown[i]) { wasDown[i] = down[i]; const k = down[i] ? 0.001 : treeScale[i]; trees.setMatrixAt(i, m4.compose(treePos[i], q, v3.set(k, k, k))); changed = true; }
          if (changed) trees.instanceMatrix.needsUpdate = true;
        }
        // vision
        if (vTeam && (Math.abs(t - visT) > 0.3 || vTeam !== visTeam)) { visT = t; visTeam = vTeam; computeVision(vis, d, world, log ? down : null, vTeam, t); fogTex.needsUpdate = true; }
        terrainMat.uniforms.fogOn.value = vTeam ? 1 : 0; terrainMat.uniforms.night.value = isNight(t) ? 0.55 : 0;
        // buildings
        for (const b of buildings) { const alive = b.s.death_t == null || t < b.s.death_t; b.gem.visible = alive; b.grp.scale.y = alive ? 1 : 0.3; }
        // creeps
        const C = d.creeps; let n = 0;
        if (C.t.length) {
          const si = idxAt(C.t, t), u = si + 1 < C.t.length ? Math.max(0, Math.min(1, (t - C.t[si]) / (C.t[si + 1] - C.t[si] || 1))) : 0;
          for (const id of C.bySample[si]) {
            if (n >= CREEP_MAX) break;
            const o = C.off[id] + si - C.start[id], kind = C.kind[id]; let x = C.x[o], y = C.y[o];
            if (si + 1 < C.start[id] + C.len[id]) { x += (C.x[o + 1] - x) * u; y += (C.y[o + 1] - y) * u; }
            if (vTeam && kind !== vTeam - 2 && !seenAt(vis, x, y)) continue;   // the other side's creeps in the dark
            const k = kind >= CreepKind.Roshan ? 3.4 : C.big[id] ? 1.5 : 1;
            creeps.setMatrixAt(n, m4.compose(at(x, y), q, v3.set(k, k, k))); creeps.setColorAt(n, creepCol[Math.min(4, kind)]); n++;
          }
        }
        creeps.count = n; creeps.instanceMatrix.needsUpdate = true; if (creeps.instanceColor) creeps.instanceColor.needsUpdate = true;
        // wards
        let wn = 0;
        for (const w of d.wards) { if (wn >= WARD_MAX || t < w.t0 || (w.t1 != null && t >= w.t1) || (vTeam && w.team !== vTeam)) continue; wards.setMatrixAt(wn, m4.compose(at(w.x, w.y), q, one)); wards.setColorAt(wn, w.type === "obs" ? obsCol : senCol); wn++; }
        wards.count = wn; wards.instanceMatrix.needsUpdate = true; if (wards.instanceColor) wards.instanceColor.needsUpdate = true;
        // heroes
        for (const H of heroes) {
          const st = heroAt(d, H.h.slot, t), p3 = at(st.x, st.y);
          const mv = Math.hypot(p3.x - H.last.x, p3.z - H.last.z); if (mv > 0.02 && mv < 8) H.yaw = Math.atan2(p3.x - H.last.x, p3.z - H.last.z);
          H.last.copy(p3); H.grp.position.copy(p3); H.grp.rotation.y = H.yaw;
          const how = invisibleAt(d, H.h.slot, t) || (P.smokes.some((m) => m.heroes.some((x) => x.slot === H.h.slot && t >= x.from && t < x.to)) ? "smoke" : null);
          const enemy = !!vTeam && H.h.team !== vTeam, hidden = enemy && (!seenAt(vis, st.x, st.y) || (!!how && !revealed(d, H.h.slot, t, st.x, st.y, how)));
          H.veil.visible = !!how && st.alive; H.grp.visible = true; H.grp.scale.setScalar(st.alive ? 1 : 0.6);
          v3.copy(p3); v3.y += TOKEN_H + 0.5; v3.project(camera);
          const on = v3.z < 1 && v3.x > -1.1 && v3.x < 1.1 && v3.y > -1.1 && v3.y < 1.1, dist = camera.position.distanceTo(p3), size = Math.max(22, Math.min(46, 1500 / dist));
          H.tag.style.display = on ? "" : "none";
          if (on) {
            H.tag.style.transform = `translate(${((v3.x + 1) / 2) * rect.width}px, ${((1 - v3.y) / 2) * rect.height}px) translate(-50%, -100%)`;
            H.tag.style.width = `${size}px`; H.tag.style.opacity = !st.alive ? "0.3" : hidden ? "0.38" : how ? "0.75" : "1"; H.tag.style.zIndex = String(Math.round(2000 - dist * 4));
            H.tag.classList.toggle("sel", sel === H.h.slot); H.tag.classList.toggle("hid", hidden); H.bar.style.width = `${st.maxHp > 0 && st.alive ? (100 * st.hp) / st.maxHp : 0}%`;
          }
        }
        // casts in the last second and a half
        let rn = 0;
        for (let i = idxCast(casts, t - 1.5); i < casts.length && casts[i].t <= t && rn < rings.length; i++) {
          const e = casts[i], age = (t - e.t) / 1.5, c = heroAt(d, e.hero, e.t), tx = e.x || e.y ? e.x! : e.target >= 0 ? heroAt(d, e.target, e.t).x : c.x, ty = e.x || e.y ? e.y! : e.target >= 0 ? heroAt(d, e.target, e.t).y : c.y;
          const r = rings[rn++], k = 1.2 + age * 2.2; r.visible = true; r.position.copy(at(tx, ty, 0.12)); r.scale.set(k, k, k);
          (r.material as T.MeshBasicMaterial).color.set(TEAM_COLOR[d.heroes[e.hero].team] || "#fff"); (r.material as T.MeshBasicMaterial).opacity = 0.85 * (1 - age);
        }
        for (; rn < rings.length; rn++) rings[rn].visible = false;
        // camera follows the selected hero when asked
        if (P.getFollow() && sel != null) { const st = heroAt(d, sel, t), tgt = at(st.x, st.y); const dx = tgt.x - controls.target.x, dz = tgt.z - controls.target.z; controls.target.x += dx * 0.12; controls.target.z += dz * 0.12; camera.position.x += dx * 0.12; camera.position.z += dz * 0.12; }
        controls.update(); renderer.render(scene, camera);
      };
      frame();
      cleanup = () => { ro.disconnect(); controls.dispose(); renderer.dispose(); renderer.domElement.remove(); tagBox.innerHTML = ""; scene.traverse((o) => { const mesh = o as T.Mesh; if (mesh.geometry) mesh.geometry.dispose(); }); };
    })();
    return () => { dead = true; cancelAnimationFrame(raf); cleanup(); };
    // the scene is built once per match; everything that changes is read through props.current each frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.d, p.world]);

  return <div className="view3d" ref={host}><div className="tags3d" ref={tags} /></div>;
}

// first cast at or after time t (casts are in time order)
function idxCast(casts: { t: number }[], t: number): number {
  let lo = 0, hi = casts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (casts[mid].t < t) lo = mid + 1; else hi = mid; }
  return lo;
}

