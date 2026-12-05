"use client";

// The replay in 3D: the map backdrop draped over the real ground levels, trees that fall and regrow, buildings,
// creeps, wards and the ten heroes, with the same clock and selection as the 2D map. three.js is loaded only when
// this view is opened. Without models it shows simple low-poly stand-ins of our own, with hero portraits as page
// images floated over the scene. When /data/models.json lists a model store, heroes, lane creeps, Roshan and the
// buildings are loaded from it as small animated models (run, attack, cast, die) and replace the stand-ins one by one.
import { useEffect, useRef, useState } from "react";
import Hud3D from "@/components/Hud3D";
import { buildDirector } from "@/lib/director";
import { sfx, sfxMute, sfxStart, sfxStop } from "@/lib/sfx";
import type * as T from "three";
import { CreepKind, type MatchData } from "@/lib/types";
import { heroAt, idxAt } from "@/lib/timeline";
import { ACT_NAME, Act, ReplayEngine } from "@/lib/engine";
import { type Smoke } from "@/lib/study";
import { SIGNATURE } from "@/lib/signature";
import { TEAM_COLOR, abilityIcon, heroIcon, heroShort } from "@/lib/dota";
import type { Backdrop } from "@/lib/maps";
import { type World, computeVision, newVision, revealed, seenAt, treeLog, treesDown } from "@/lib/world";

const S = 1 / 100;          // world units -> scene units
const LV = 1.28;            // one ground level (128 world units)
const TOKEN_H = 2.6;        // how high a hero's portrait floats
const MODEL_K = (1 / 0.0254) * S * 1.2;   // model metres -> scene units, 1.2x life size: with the camera at about the game's distance units read as they do in the game
// the nearest lane creeps get animated models; the rest stay simple shapes. Fewer on phones, to keep it smooth.
const CREEP_MODELS = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 22 : 40;
type Model = { scene: T.Object3D; animations: T.AnimationClip[]; pace: number };   // pace: how far one second of the run clip carries the unit, in model units
type Actor = { root: T.Object3D; mixer: T.AnimationMixer | null; actions: Record<string, T.AnimationAction>; cur: string; pace: number };

export interface View3DProps {
  d: MatchData; world: World; backdrop: Backdrop | null; smokes: Smoke[];
  getT: () => number; getSel: () => number | null; getFollow: () => boolean; getVision: () => "off" | "radiant" | "dire";
  onSelect: (slot: number) => void;
  sel: number | null; playing: boolean; onToggle: () => void; onSeek: (t: number) => void; speed: number; onSpeed: (s: number) => void; speeds: number[];
}

export default function View3D(p: View3DProps) {
  const host = useRef<HTMLDivElement>(null), tags = useRef<HTMLDivElement>(null), props = useRef(p);
  props.current = p;
  // auto camera (the director, or the selected hero), sound, and full screen
  const [auto, setAuto] = useState(true), [sound, setSound] = useState(true), [full, setFull] = useState(false), autoRef = useRef(auto);
  // hero lock: the camera stays with one hero whatever else happens, and watches the action while that hero is dead
  const [lock, setLock] = useState(false), lockRef = useRef(lock), lockAsked = useRef(0);
  autoRef.current = auto; lockRef.current = lock;
  const camRef = useRef<{ x: number; y: number; go: [number, number] | null }>({ x: 0, y: 0, go: null });
  useEffect(() => { try { if (localStorage.getItem("dota-edge-3d-sound") === "off") setSound(false); } catch {} return () => sfxStop(); }, []);
  useEffect(() => { sfxMute(!sound); }, [sound]);
  // on a phone the replay opens filling the screen, like a game; the corner button brings the page back
  useEffect(() => { if (window.matchMedia?.("(pointer: coarse) and (max-width: 900px), (pointer: coarse) and (max-height: 500px)").matches) setFull(true); }, []);
  useEffect(() => {
    const wrap = host.current?.closest(".mapwrap") as HTMLElement | null; if (!wrap) return;
    wrap.classList.toggle("full", full); document.documentElement.classList.toggle("noscroll", full);
    if (full) wrap.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    return () => { wrap.classList.remove("full"); document.documentElement.classList.remove("noscroll"); };
  }, [full]);
  useEffect(() => { const f = () => { if (!document.fullscreenElement) setFull(false); }; document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);

  useEffect(() => {
    const el = host.current, tagBox = tags.current;
    if (!el || !tagBox) return;
    let dead = false, raf = 0, cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { MapControls } = await import("three/examples/jsm/controls/MapControls.js");
      const { mergeGeometries } = await import("three/examples/jsm/utils/BufferGeometryUtils.js");
      const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }] = await Promise.all([import("three/examples/jsm/postprocessing/EffectComposer.js"),
        import("three/examples/jsm/postprocessing/RenderPass.js"), import("three/examples/jsm/postprocessing/UnrealBloomPass.js"), import("three/examples/jsm/postprocessing/OutputPass.js"), import("three/examples/jsm/postprocessing/ShaderPass.js")]);
      if (dead) return;
      const { d, world, backdrop } = props.current, g = world.grid;
      // desktops take the map's real relief when it is published (the game's own terrain heights every 32 units, and its props in
      // 2048-unit squares, built from the map file by pipeline/dataset/build_map_3d.mjs); phones and ?gfx=low keep the level grid
      const gfx0 = new URLSearchParams(window.location.search).get("gfx"), coarse0 = window.matchMedia?.("(pointer: coarse)").matches;
      const reliefBase = backdrop?.hd?.relief && (gfx0 === "high" || (gfx0 !== "low" && !coarse0)) ? backdrop.hd.relief : null;
      type ReliefTile = { k: string; tris: number; bytes: number; b: number[] };
      let relief: { grid: { minX: number; minY: number; edge: number; w: number; h: number }; water: number; tiles: ReliefTile[]; h: Int16Array } | null = null;
      if (reliefBase) try {
        const ac = new AbortController(), to = setTimeout(() => ac.abort(), 7000);
        const [ix, hb] = await Promise.all([fetch(reliefBase + "index.json", { signal: ac.signal }).then((r) => (r.ok ? r.json() : Promise.reject(r.status))),
          fetch(reliefBase + "height.bin.gz", { signal: ac.signal }).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))]);
        clearTimeout(to);
        const raw = await new Response(new Blob([hb]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        if (raw.byteLength === ix.grid.w * ix.grid.h * 2) relief = { ...ix, h: new Int16Array(raw) };
      } catch { relief = null; }
      if (dead) return;

      // smoothed ground heights at cell centres, and a lookup
      const lv = new Float32Array(g.w * g.h);
      for (let i = 0; i < lv.length; i++) lv[i] = world.elev[i] === 255 ? 3 : Math.min(world.elev[i], 6);
      const heights = new Float32Array(g.w * g.h);
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= g.w || yy >= g.h) continue; const wt = dx === 0 && dy === 0 ? 4 : 1; s += lv[yy * g.w + xx] * wt; n += wt; }
        heights[y * g.w + x] = s / n;
      }
      const RG = relief?.grid, RH = relief?.h;
      const groundY = RG && RH ? (x: number, y: number) => {
        const gx = (x - RG.minX) / RG.edge - 0.5, gy = (y - RG.minY) / RG.edge - 0.5;
        const x0 = Math.max(0, Math.min(RG.w - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(RG.h - 2, Math.floor(gy))), fx = Math.min(1, Math.max(0, gx - x0)), fy = Math.min(1, Math.max(0, gy - y0));
        const H = (i: number, j: number) => RH[j * RG.w + i];
        return ((H(x0, y0) * (1 - fx) + H(x0 + 1, y0) * fx) * (1 - fy) + (H(x0, y0 + 1) * (1 - fx) + H(x0 + 1, y0 + 1) * fx) * fy) * S;
      } : (x: number, y: number) => {
        const gx = (x - g.minX) / g.edge - 0.5, gy = (y - g.minY) / g.edge - 0.5;
        const x0 = Math.max(0, Math.min(g.w - 2, Math.floor(gx))), y0 = Math.max(0, Math.min(g.h - 2, Math.floor(gy))), fx = Math.min(1, Math.max(0, gx - x0)), fy = Math.min(1, Math.max(0, gy - y0));
        const H = (i: number, j: number) => heights[j * g.w + i];
        return ((H(x0, y0) * (1 - fx) + H(x0 + 1, y0) * fx) * (1 - fy) + (H(x0, y0 + 1) * (1 - fx) + H(x0 + 1, y0 + 1) * fx) * fy) * LV;
      };
      const at = (x: number, y: number, up = 0) => new THREE.Vector3(x * S, groundY(x, y) + up, -y * S);

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      const coarse = window.matchMedia?.("(pointer: coarse)").matches;
      // phones get up to 2x (was 1.25, which smeared everything on 3x screens); a phone that cannot keep up drops back to 1.25
      let dprCap = coarse ? 2 : 1.75; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap)); renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
      // quality: real shadows and glow on desktops; phones keep the soft round shadows and no glow.
      // ?gfx=high or ?gfx=low forces one; otherwise a desktop that cannot hold about 35 fps steps down by itself.
      const gfxQ = new URLSearchParams(window.location.search).get("gfx"), forced = gfxQ === "high" || gfxQ === "low";
      let hq = gfxQ === "high" || (!forced && !coarse);
      renderer.shadowMap.enabled = hq; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      el.appendChild(renderer.domElement);
      // from here on something exists to take down, whenever the view is closed (even mid-load)
      const undo: (() => void)[] = [];
      cleanup = () => {
        for (const f of undo) f(); tagBox.innerHTML = "";
        scene.traverse((o) => { const mesh = o as T.Mesh; mesh.geometry?.dispose(); for (const m of ([] as T.Material[]).concat(mesh.material || [])) { for (const v of Object.values(m)) if (v && (v as T.Texture).isTexture) (v as T.Texture).dispose(); m.dispose(); } });
        renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
      };
      let dirty = 8;   // frames still owed after something loaded or resized
      const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05080c);
      const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 700);
      // start like the game's camera: looking down at about 56 degrees on wherever the heroes are right now
      const t0 = props.current.getT(), sel0 = props.current.getSel(); let fx = 0, fy = 0, fn = 0;
      for (const h of d.heroes) { const st = heroAt(d, h.slot, t0); if (st.alive && (sel0 == null || sel0 === h.slot)) { fx += st.x; fy += st.y; fn++; } }
      // about the game's own framing: at the start a desktop screen shows about 1500 units of the map top to bottom (the game shows
      // 1100-1300), a phone a little more. While the auto camera or a followed hero drives it, the camera backs out as far as the
      // heroes around the action are spread (up to about twice as far), so a whole fight still fits; scrolling hands zoom to the viewer.
      const focus = fn ? { x: (fx / fn) * S, z: -(fy / fn) * S } : { x: 0, z: 0 }, spread = coarse ? 27 : 21;
      camera.position.set(focus.x, spread * 0.85, focus.z + spread * 0.53);
      const controls = new MapControls(camera, renderer.domElement);
      Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 7, maxDistance: 260, maxPolarAngle: 1.0, screenSpacePanning: false, zoomToCursor: true });
      controls.target.set(focus.x, 2, focus.z);
      // dragging the map takes the camera over from the director
      let downX = 0, downY = 0, held = false;
      renderer.domElement.addEventListener("pointerdown", (e) => { held = true; downX = e.clientX; downY = e.clientY; });
      renderer.domElement.addEventListener("pointermove", (e) => { if (held && autoRef.current && Math.hypot(e.clientX - downX, e.clientY - downY) > 10) setAuto(false); });
      let autoZoom = true; const handZoom = () => { autoZoom = false; };
      renderer.domElement.addEventListener("wheel", handZoom, { passive: true }); renderer.domElement.addEventListener("touchmove", (e) => { if (e.touches.length > 1) autoZoom = false; }, { passive: true });
      const up = () => { held = false; }; window.addEventListener("pointerup", up); undo.push(() => window.removeEventListener("pointerup", up), () => controls.dispose());
      const dir = buildDirector(d), baseD = camera.position.distanceTo(controls.target), zOff = new THREE.Vector3();
      const hemi = new THREE.HemisphereLight(0xb8d2ff, 0x5a4630, 1.15); scene.add(hemi);
      const SUN_DIR = new THREE.Vector3(-40, 70, 30).normalize();
      const sun = new THREE.DirectionalLight(0xfff0d6, 3.0); sun.position.copy(SUN_DIR).multiplyScalar(80); scene.add(sun, sun.target);
      sun.castShadow = hq; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
      Object.assign(sun.shadow.camera, { near: 10, far: 170 });
      // the rim: heroes in the game carry a bright edge that lifts them off the ground; one shared colour for all models
      const rimU = { value: new THREE.Color(0xffe2b8) }, rimK = { value: 0.75 };
      const addRim = (m: T.MeshStandardMaterial) => {
        m.onBeforeCompile = (sh) => { sh.uniforms.rimCol = rimU; sh.uniforms.rimK = rimK;
          sh.fragmentShader = "uniform vec3 rimCol; uniform float rimK;\n" + sh.fragmentShader.replace("#include <opaque_fragment>",
            "float rimF = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.6); outgoingLight += rimCol * rimF * rimK * (0.35 + 0.65 * diffuseColor.rgb);\n#include <opaque_fragment>"); };
        m.customProgramCacheKey = () => "rim";
      };

      // Dota-style hero shading, for models built with the game's masks (models/v3; see build-heroes.mjs MASKS=1): soft light bent through
      // the material's own diffuse-warp ramp, a tight highlight where the specular mask says, a rim where the rim mask says, and
      // self-illumination from its mask instead of the colour map. The two packed mask textures arrive in the occlusion and metal/rough
      // slots and are taken out of them here, so three.js never reads them as occlusion or metalness.
      type DotaX = { exp: number; spec: number; rim: number; specCol: number[]; rimCol: number[]; sel: number; tint?: number; warp?: number[][]; fres?: number[]; masks?: number };
      const rampTex = new Map<string, T.DataTexture>();
      const ramp = (rows: number[][], srgb: boolean) => { const k = (srgb ? "s" : "l") + rows.map((r) => r.join(",")).join("/"); let t = rampTex.get(k);
        if (!t) { const w = rows[0].length / 3, h = rows.length, px = new Uint8Array(w * h * 4);
          rows.forEach((r, y) => { for (let x = 0; x < w; x++) { px.set([r[x * 3], r[x * 3 + 1], r[x * 3 + 2], 255], (y * w + x) * 4); } });
          t = new THREE.DataTexture(px, w, h, THREE.RGBAFormat); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.magFilter = t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; rampTex.set(k, t); }
        return t; };
      const dotaShade = (m: T.MeshStandardMaterial, x: DotaX) => {
        const mA = m.aoMap, mB = m.metalnessMap; if (!x?.masks || !mA || !mB || !m.map) return false;
        m.aoMap = null; m.metalnessMap = null; m.roughnessMap = null; m.metalness = 0; m.roughness = 1;
        for (const t of [mA, mB]) { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; }
        const hasWarp = !!x.warp && x.warp.length === 2, hasFres = !!x.fres;
        const u = { dA: { value: mA }, dB: { value: mB }, dWarp: { value: hasWarp ? ramp(x.warp!, true) : null }, dFres: { value: hasFres ? ramp([x.fres!], false) : null },
          dExpBase: { value: x.exp }, dSpec: { value: x.spec }, dRim: { value: x.rim }, dSpecCol: { value: new THREE.Color().fromArray(x.specCol) }, dRimCol: { value: new THREE.Color().fromArray(x.rimCol) },
          dSel: { value: x.sel }, dTint: { value: x.tint ?? 0.5 }, rimCol: rimU, rimK };
        m.userData.dotaU = u;   // for ?debug3d tuning
        m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, u);
          const defs = (hasWarp ? "#define D_WARP\n" : "") + (hasFres ? "#define D_FRES\n" : "");
          sh.fragmentShader = defs + `uniform sampler2D dA, dB, dWarp, dFres; uniform float dExpBase, dSpec, dRim, dSel, dTint, rimK; uniform vec3 dSpecCol, dRimCol, rimCol;\n` + sh.fragmentShader
            .replace("#include <lights_physical_pars_fragment>", `#include <lights_physical_pars_fragment>
float dSpecI, dRimI, dSelf, dMetal, dExpo, dWarpRow, dFresS; vec3 dBase;
void RE_Direct_Dota(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  float ndl = dot(geometryNormal, directLight.direction), hl = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
#ifdef D_WARP
  vec3 warp = texture2D(dWarp, vec2(hl, dWarpRow)).rgb;
#else
  vec3 warp = vec3(smoothstep(0.3, 0.9, hl));
#endif
  reflectedLight.directDiffuse += directLight.color * warp * BRDF_Lambert(material.diffuseColor) * (1.0 - 0.6 * dMetal);
  vec3 rr = reflect(-directLight.direction, geometryNormal);
  float sp = pow(max(dot(rr, geometryViewDir), 0.0), dExpo) * smoothstep(-0.05, 0.2, ndl);
  vec3 sc = mix(mix(dSpecCol, dBase, dTint), dBase, dMetal);
  reflectedLight.directSpecular += directLight.color * sp * dSpecI * min(dSpec, 4.0) * dFresS * sc * (0.18 + 0.5 * dMetal);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Dota`)
            .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
{ vec3 ma = texture2D(dA, vMapUv).rgb, mb = texture2D(dB, vMapUv).rgb;
  dSpecI = ma.r; dRimI = ma.g; dSelf = ma.b; dMetal = mb.r; dExpo = 1.0 + dExpBase * mb.g * 2.0; dWarpRow = (dSel > 0.5 && mb.b > 0.5) ? 0.75 : 0.25; dBase = diffuseColor.rgb;
  float nv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
#ifdef D_FRES
  vec3 fw = texture2D(dFres, vec2(nv, 0.5)).rgb; dFresS = 0.3 + 0.7 * fw.b; dRimI *= fw.g;
#else
  dFresS = 0.3 + 0.7 * pow(1.0 - nv, 2.0); dRimI *= pow(1.0 - nv, 2.5);
#endif
}`)
            .replace("#include <opaque_fragment>", `{ vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  outgoingLight += rimCol * dRimCol * dRimI * min(dRim, 2.0) * rimK * 0.6 * (0.55 + 0.45 * clamp(dot(normal, upV), 0.0, 1.0));
  outgoingLight = mix(outgoingLight, diffuseColor.rgb * 1.15, dSelf); }
#include <opaque_fragment>`); };
        m.customProgramCacheKey = () => "dota" + (hasWarp ? "w" : "") + (hasFres ? "f" : "");
        return true;
      };

      // ---- models (optional): a manifest names the store and what it holds ----
      const store: { base: string; heroes: string[]; units: string[] } | null = await fetch("/data/models.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      // desktops (and ?gfx=high) load the sharper sets where they have the model: v3 (with the game's shading masks), then v2;
      // phones and ?gfx=low keep the light v1 set and its plain material
      type Store = { base: string; heroes: string[]; units: string[] };
      const sharps: Store[] = store && hq ? (await Promise.all(["/data/models-v3.json", "/data/models-v2.json"].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)))).filter(Boolean) : [];
      if (dead) { cleanup(); return; }
      // which of a hero's ability slots each ability sits in, so the matching cast animation can play
      // the game's own table of which model and size each neutral unit uses
      const unitModel: Record<string, [string, number]> = store ? await fetch("/data/unit-models.json").then((r) => (r.ok ? r.json() : null)).then((j) => j?.units || {}).catch(() => ({})) : {};
      const castSlot: Record<string, number> = store ? await fetch("/data/cast-slots.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : {};
      if (dead) { cleanup(); return; }
      let loadModel: (name: string) => Promise<Model | null> = async () => null;
      let cloneSkinned: (o: T.Object3D) => T.Object3D = (o) => o.clone();
      if (store) {
        const [{ GLTFLoader }, { MeshoptDecoder }, SkeletonUtils] = await Promise.all([import("three/examples/jsm/loaders/GLTFLoader.js"), import("three/examples/jsm/libs/meshopt_decoder.module.js"), import("three/examples/jsm/utils/SkeletonUtils.js")]);
        if (dead) { cleanup(); return; }
        const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder); cloneSkinned = (o) => SkeletonUtils.clone(o);
        const cache = new Map<string, Promise<Model | null>>();
        loadModel = (name) => {
          if (!cache.has(name)) cache.set(name, (async () => {
            let res: Response | null = null;
            for (const st of sharps) if (!res?.ok && (st.heroes.includes(name) || st.units.includes(name))) res = await fetch(`${st.base}${name}.glbz`).catch(() => null);
            if (!res?.ok) res = await fetch(`${store.base}${name}.glbz`); if (!res.ok) return null;
            let buf = await res.arrayBuffer(); const u8 = new Uint8Array(buf);
            if (u8[0] === 0x1f && u8[1] === 0x8b) buf = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
            const g = await loader.parseAsync(buf, ""); let pace = 0;
            // game materials expect the game's lighting; here they are made matte and lit a little by their own texture so they read at any hour
            g.scene.traverse((o) => { if ((o as T.Mesh).isMesh) o.castShadow = true;
              for (const m of ([] as T.Material[]).concat((o as T.Mesh).material || [])) { const sm = m as T.MeshStandardMaterial; if (!sm.isMeshStandardMaterial) continue; if (sm.map) sm.map.anisotropy = renderer.capabilities.getMaxAnisotropy(); sm.emissive.set(0xffffff); sm.emissiveMap = sm.map;
                if (hq && dotaShade(sm, sm.userData?.dota as DotaX)) { sm.emissiveIntensity = 0.05; continue; }
                sm.aoMap = null; sm.metalnessMap = null; sm.roughnessMap = null; sm.metalness = 0; sm.roughness = 0.72; sm.emissiveIntensity = sm.map ? (sm.normalMap ? 0.08 : 0.14) : 0.04; addRim(sm); } });
            // The clips move the unit along the ground themselves (a run cycle travels several metres, then snaps back).
            // The replay already says where the unit is, so that travel is taken out and only the motion in place is kept.
            for (const c of g.animations) if (c.name !== "die") for (const tr of c.tracks) {
              if (!tr.name.endsWith(".position")) continue; const v = tr.values, k = v.length / 3, tm = tr.times; if (k < 2) continue;
              const nx = v[k * 3 - 3] - v[0], ny = v[k * 3 - 2] - v[1], nz = v[k * 3 - 1] - v[2], net = Math.hypot(nx, ny, nz); if (net < 0.3) continue;
              const span = tm[k - 1] - tm[0] || 1; for (let j = 0; j < k; j++) { const u = (tm[j] - tm[0]) / span; v[j * 3] -= nx * u; v[j * 3 + 1] -= ny * u; v[j * 3 + 2] -= nz * u; }
              if (c.name === "run") pace = Math.max(pace, net / span);
            }
            return { scene: g.scene, animations: g.animations, pace };
          })().catch(() => null));
          return cache.get(name)!;
        };
      }
      const actor = (src: Model, scale: number, share = false): Actor => {
        const root = share ? cloneSkinned(src.scene) : src.scene; root.scale.setScalar(scale);
        const mixer = src.animations.length ? new THREE.AnimationMixer(root) : null, actions: Record<string, T.AnimationAction> = {};
        if (mixer) for (const c of src.animations) actions[c.name] = mixer.clipAction(c);
        if (!actions.cast) { const any = [1, 2, 3, 4, 5, 6].map((n) => actions[`cast${n}`]).find(Boolean); if (any) actions.cast = any; }
        if (actions.die) { actions.die.setLoop(THREE.LoopOnce, 1); actions.die.clampWhenFinished = true; }
        for (const [k, a] of Object.entries(actions)) if (k.startsWith("cast")) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
        return { root, mixer, actions, cur: "", pace: src.pace * scale };
      };
      // Some item parts do not follow the unit's skeleton and end up far away or stretched across the map once the
      // animation plays. Whatever is not on the unit itself is hidden rather than shown wrong.
      const box = new THREE.Box3(), mid = new THREE.Vector3(), ext = new THREE.Vector3();
      const hideStrays = (root: T.Object3D, cx: number, cz: number) => {
        root.updateMatrixWorld(true);
        root.traverse((o) => { const m = o as T.Mesh; if (!m.isMesh || !m.visible) return; box.setFromObject(m, true); if (box.isEmpty()) return; box.getCenter(mid); box.getSize(ext);
          if (Math.hypot(mid.x - cx, mid.z - cz) > 4.5 || Math.max(ext.x, ext.y, ext.z) > 11) m.visible = false; });
      };
      const play = (a: Actor, name: string) => {
        const next = a.actions[name] || a.actions.idle; if (!next || a.cur === name) return;
        next.reset(); if (a.cur && a.actions[a.cur]) next.crossFadeFrom(a.actions[a.cur], name === "die" ? 0.1 : 0.2, false);
        next.play(); a.cur = name;
      };

      // ---- terrain: the backdrop on the height grid, dimmed where the chosen team cannot see ----
      const vis = newVision(world);
      const fogTex = new THREE.DataTexture(vis.seen as unknown as BufferSource, vis.w, vis.h, THREE.RedFormat, THREE.UnsignedByteType);
      fogTex.magFilter = fogTex.minFilter = THREE.LinearFilter; fogTex.needsUpdate = true;
      const W = g.w * g.edge, Hh = g.h * g.edge, geo = new THREE.PlaneGeometry(1, 1, RG ? RG.w : coarse ? 160 : 320, RG ? RG.h : coarse ? 164 : 328), pos = geo.attributes.position, uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = g.minX + (pos.getX(i) + 0.5) * W, y = g.minY + (pos.getY(i) + 0.5) * Hh;
        pos.setXYZ(i, x * S, groundY(x, y), -y * S);
        if (backdrop) uv.setXY(i, (x - backdrop.x0) / backdrop.w, (y - backdrop.y0) / backdrop.h);
      }
      geo.computeVertexNormals();
      let onMapImage: ((img: HTMLImageElement) => void) | null = null, mapImage: HTMLImageElement | null = null;
      // desktops take the sharper ground (a 4096 picture, plus 8192 tiles around the camera, below); phones and ?gfx=low the 3072 one
      const hd = hq && backdrop?.hd ? backdrop.hd : null, mapPx = hd ? 4096 : 3072;
      const gotMap = (tx: T.Texture) => { dirty = 4; mapImage = tx.image as HTMLImageElement; onMapImage?.(mapImage); if (win) { win.c0 = -1; terrainU.winOn.value = 1; } };
      const mapTex = backdrop ? new THREE.TextureLoader().load(hd ? hd.src : backdrop.src, gotMap, undefined, () => { if (hd && mapTex) new THREE.TextureLoader().load(backdrop.src, (tx) => { mapTex.image = tx.image; mapTex.needsUpdate = true; gotMap(tx); }); }) : null;
      if (mapTex) { mapTex.colorSpace = THREE.SRGBColorSpace; mapTex.anisotropy = renderer.capabilities.getMaxAnisotropy(); }
      // the ground right around the camera at 8192 (about 2.5 game units a pixel): a 4 x 4 block of 512 tiles drawn into one texture,
      // moved along with the camera; outside it the 4096 picture shows
      const WIN = 2048, win = hd ? { cv: document.createElement("canvas"), r0: -1, c0: -1, img: new Map<string, HTMLImageElement>(), asked: new Set<string>() } : null;
      if (win) win.cv.width = win.cv.height = WIN;
      const winCtx = win ? win.cv.getContext("2d") : null, winTex = win ? new THREE.CanvasTexture(win.cv) : null;
      if (winTex) { winTex.colorSpace = THREE.SRGBColorSpace; winTex.anisotropy = renderer.capabilities.getMaxAnisotropy(); }
      const winRect = new THREE.Vector4(0, 0, 0, 0);
      const drawTile = (r: number, c: number) => { const im = win!.img.get(`${r}_${c}`); if (im && winCtx) { winCtx.drawImage(im, (c - win!.c0) * 512, (r - win!.r0) * 512, 512, 512); winTex!.needsUpdate = true; dirty = 3; } };
      const placeWin = (u: number, v: number) => {
        if (!win || !winCtx || !hd) return;
        const c0 = Math.max(0, Math.min(12, Math.round(u * 16 - 2))), r0 = Math.max(0, Math.min(12, Math.round((1 - v) * 16 - 2)));
        if (c0 === win.c0 && r0 === win.r0) return;
        win.c0 = c0; win.r0 = r0; winRect.set(c0 / 16, 1 - (r0 + 4) / 16, (c0 + 4) / 16, 1 - r0 / 16);
        if (mapImage) { const iw = mapImage.width, ih = mapImage.height; winCtx.drawImage(mapImage, (c0 / 16) * iw, (r0 / 16) * ih, iw / 4, ih / 4, 0, 0, WIN, WIN); } else winCtx.clearRect(0, 0, WIN, WIN);
        for (let r = r0; r < r0 + 4; r++) for (let c = c0; c < c0 + 4; c++) {
          const k = `${r}_${c}`; if (win.img.has(k)) { drawTile(r, c); continue; } if (win.asked.has(k)) continue; win.asked.add(k);
          const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => { win.img.set(k, im); if (r >= win.r0 && r < win.r0 + 4 && c >= win.c0 && c < win.c0 + 4) drawTile(r, c); }; im.src = `${hd.tiles}${k}.webp`;
        }
        winTex!.needsUpdate = true; dirty = 3;
      };
      // the map's props (cliff walls, ramps, rocks, walls, statues, shrubs, camps, shops, outposts, watchers, lotus pools, fountains) in
      // 2048-unit squares: the squares near the camera are fetched and shown, far ones hidden; the props share one texture per material
      const propTex = new Map<string, { tex: T.Texture; ok: boolean; wait: ((t: T.Texture) => void)[] }>(), propTiles = new Map<string, T.Object3D | null>();
      let propLoader: Promise<{ parseAsync: (b: ArrayBuffer, p: string) => Promise<{ scene: T.Object3D }> }> | null = null, lastNear = 0;
      const PROP_R = 24;   // scene units (2400 game units) around the camera
      // the props are lit like the ground: their rock textures are pale grey and take their colour from each prop's own tint, they darken
      // toward their foot (the lowest ground nearby; cheap contact shading so a cliff reads as a wall, not a flat shape), and they follow the fog of war and the night like the ground does
      const propTexture = (file: string, onReady: (t: T.Texture) => void) => {
        let e = propTex.get(file);
        if (!e) { const ent: { tex: T.Texture; ok: boolean; wait: ((t: T.Texture) => void)[] } = { tex: null as unknown as T.Texture, ok: false, wait: [] }; e = ent; propTex.set(file, ent);
          ent.tex = new THREE.TextureLoader().load(reliefBase + "tex/" + file, () => { ent.ok = true; for (const w of ent.wait) w(ent.tex); ent.wait.length = 0; dirty = 3; });
          ent.tex.flipY = false; ent.tex.colorSpace = THREE.SRGBColorSpace; ent.tex.anisotropy = 4; ent.tex.wrapS = ent.tex.wrapT = THREE.RepeatWrapping; }
        if (e.ok) onReady(e.tex); else e.wait.push(onReady);
      };
      const bdOrgU = { value: new THREE.Vector2(backdrop?.x0 ?? 0, backdrop?.y0 ?? 0) }, bdSpanU = { value: new THREE.Vector2(backdrop?.w ?? 1, backdrop?.h ?? 1) };
      const propU = { hMin: { value: null as T.Texture | null }, hasLow: { value: 0 }, propK: { value: 2.4 }, propG: { value: 1.5 }, propL: { value: 0.055 }, propC: { value: 1.5 }, propM: { value: 6.0 }, pitK: { value: 0.25 }, pits: { value: new THREE.Vector4(2750, -2350, -2900, 2300) } };   // the game's map lighting is brighter than ours; this lines the props up with the ground picture
      // shared by the props and the buildings: K scales the colour, G adds contrast to the texture (1 = none)
      const groundShade = (own: { propK: { value: number }; propG: { value: number } }) => (sh: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
        Object.assign(sh.uniforms, propU, own, { gmap: terrainU.gmap, hasMap: terrainU.hasMap, bdOrg: bdOrgU, bdSpan: bdSpanU, fogTex: terrainU.fogTex, fogOn: terrainU.fogOn, night: terrainU.night, org: terrainU.org, span: terrainU.span, hOrg: hOrgU, hSpan: hSpanU });
        sh.vertexShader = sh.vertexShader.replace("void main() {", "varying vec3 vPw;\nvoid main() {").replace("#include <project_vertex>", "#include <project_vertex>\n  vPw = (modelMatrix * vec4(transformed, 1.0)).xyz;");
        sh.fragmentShader = sh.fragmentShader.replace("void main() {", "uniform sampler2D hMin; uniform float hasLow; uniform sampler2D gmap; uniform float hasMap; uniform vec2 bdOrg; uniform vec2 bdSpan; uniform sampler2D fogTex; uniform float fogOn; uniform float night; uniform float propK; uniform float propG; uniform float propL; uniform float propC; uniform float propM; uniform float pitK; uniform vec4 pits; uniform vec2 org; uniform vec2 span; uniform vec2 hOrg; uniform vec2 hSpan; varying vec3 vPw;\nvoid main() {")
          .replace("#include <map_fragment>", `#include <map_fragment>
            #ifdef USE_MAP
              diffuseColor.rgb *= pow(max(sampledDiffuseColor.rgb, vec3(1e-4)), vec3(propG - 1.0));   // the pale rock textures with more contrast, so cracks and edges read
            #endif
            vec2 pw = vec2(vPw.x * 100.0, -vPw.z * 100.0);
            float low = texture2D(hMin, (pw - hOrg) / hSpan).r * 8.0;
            diffuseColor.rgb *= propK * (hasLow > 0.5 ? mix(0.4, 1.0, smoothstep(0.0, 1.4, vPw.y - low)) : 1.0);
            // the ground picture is the game's own render with its baked light: a prop in a dark place (the Dire, deep jungle, the river) is darkened to match
            if (hasMap > 0.5) { vec3 reg = textureLod(gmap, (pw - bdOrg) / bdSpan, propM).rgb; diffuseColor.rgb *= clamp(pow(dot(reg, vec3(0.6, 0.4, 0.0)) / propL, 0.75), 0.35, 1.3); }   // red and green only: the picture paints the river bright cyan
            { vec3 dc = diffuseColor.rgb; float grey = 1.0 - smoothstep(0.15, 0.4, (max(dc.r, max(dc.g, dc.b)) - min(dc.r, min(dc.g, dc.b))) / max(dc.r, max(dc.g, max(dc.b, 1e-3))));
              diffuseColor.rgb *= mix(1.0, mix(pitK, 1.0, smoothstep(450.0, 800.0, min(distance(pw, pits.xy), distance(pw, pits.zw)))), grey); }   // the Roshan pits: pale stone that the map picture lights up; held down to the game's grey
            diffuseColor.rgb /= 1.0 + diffuseColor.rgb * propC;   // pale stone (the Roshan pit, the Radiant walls) rolls off instead of glaring white
            if (fogOn > 0.5) diffuseColor.rgb *= mix(0.32, 1.0, texture2D(fogTex, (pw - org) / span).r);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.92, 1.14), night);`);
      };
      const propShade = groundShade({ propK: propU.propK, propG: propU.propG });
      // buildings: the same light as the props on top of their own (hero) shading, instead of glowing with their own texture
      const bldU = { propK: { value: 1.0 }, propG: { value: 1.0 } }, bldShade = groundShade(bldU);
      const groundLit = (m: T.MeshStandardMaterial) => {
        if (m.userData.groundLit) return; m.userData.groundLit = true;
        const prev = m.onBeforeCompile, key = m.customProgramCacheKey();
        m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); bldShade(sh); };
        m.customProgramCacheKey = () => key + "+ground"; m.emissiveIntensity = 0; m.needsUpdate = true;
      };
      const propMat = (src: T.MeshStandardMaterial) => {
        const x = (src.userData || {}) as { tex?: string | null }, cut = src.alphaTest > 0 || src.transparent;
        // the game multiplies by the tint as stored (an sRGB value), not by its linear value as glTF does, which would make every tinted prop far too dark
        const m = new THREE.MeshStandardMaterial({ name: src.name, color: src.color.clone().convertLinearToSRGB(), roughness: 0.9, metalness: 0, side: src.side, alphaTest: cut ? Math.max(0.35, src.alphaTest || 0.5) : 0, transparent: false });
        // the Roshan pit's cliff stone and temple blocks carry the palest tints on the map; that rock is held to a mid grey so the pit reads as stone, not as a white blob
        { const cap = /^cliff_/.test(src.name) ? 0.5 : /^temple_stairs/.test(src.name) ? 0.6 : 1, mx = Math.max(m.color.r, m.color.g, m.color.b); if (mx > cap) m.color.multiplyScalar(cap / mx); }
        m.onBeforeCompile = propShade; m.customProgramCacheKey = () => "prop";
        // a texture still loading draws black, so it goes on once it has arrived; a cut-out card stays hidden until then
        if (x.tex && reliefBase) { if (cut) m.visible = false; propTexture(x.tex, (t) => { m.map = t; m.visible = true; m.needsUpdate = true; }); }
        return m;
      };
      const reliefNear = (cx: number, cy: number, now: number) => {
        if (!relief || !reliefBase || now - lastNear < 400) return; lastNear = now;
        const px = cx * S, pz = -cy * S;
        for (const t of relief.tiles) {
          const dx = Math.max(t.b[0] - px, 0, px - t.b[3]), dz = Math.max(t.b[2] - pz, 0, pz - t.b[5]), dd = Math.hypot(dx, dz);
          const have = propTiles.get(t.k);
          if (have) { const on = dd < PROP_R + 8; if (have.visible !== on) { have.visible = on; dirty = 2; } continue; }
          if (have === null || dd > PROP_R) continue;
          propTiles.set(t.k, null);
          propLoader ||= Promise.all([import("three/examples/jsm/loaders/GLTFLoader.js"), import("three/examples/jsm/libs/meshopt_decoder.module.js")])
            .then(([{ GLTFLoader }, { MeshoptDecoder }]) => { const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); return l; });
          (async () => {
            const res = await fetch(`${reliefBase}tiles/${t.k}.glbz`); if (!res.ok || dead) return;
            let buf = await res.arrayBuffer(); const u8 = new Uint8Array(buf);
            if (u8[0] === 0x1f && u8[1] === 0x8b) buf = await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
            const gl = await (await propLoader!).parseAsync(buf, ""); if (dead) return;
            gl.scene.traverse((o) => { const m = o as T.Mesh; if (!m.isMesh) return; const old = m.material as T.MeshStandardMaterial; m.material = propMat(old); old.dispose();
              m.castShadow = hq; m.receiveShadow = hq && !(m.material as T.MeshStandardMaterial).alphaTest; });
            gl.scene.matrixAutoUpdate = false; propTiles.set(t.k, gl.scene); scene.add(gl.scene); dirty = 4;
          })().catch(() => {});
        }
      };
      // tree shade: a soft dark patch thrown by every standing tree, away from the sun; painted once and redrawn when trees fall or regrow
      const SHN = coarse ? 1024 : 2048, shCan = document.createElement("canvas"); shCan.width = shCan.height = SHN;
      const shCtx = shCan.getContext("2d")!, blobC = document.createElement("canvas"); blobC.width = blobC.height = 64;
      { const c2 = blobC.getContext("2d")!, gr = c2.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(0,0,0,0.62)"); gr.addColorStop(0.55, "rgba(0,0,0,0.38)"); gr.addColorStop(1, "rgba(0,0,0,0)"); c2.fillStyle = gr; c2.fillRect(0, 0, 64, 64); }
      const shTex = new THREE.CanvasTexture(shCan); shTex.colorSpace = THREE.NoColorSpace; shTex.generateMipmaps = false; shTex.minFilter = THREE.LinearFilter;
      // the ground is lit like everything else, so it takes the sun, the night and the shadows of units and buildings
      const terrainU = { gmap: { value: mapTex }, hasMap: { value: mapTex ? 1 : 0 }, winTex: { value: winTex }, winOn: { value: 0 }, winRect: { value: winRect }, mapPx: { value: mapPx }, fogTex: { value: fogTex }, fogOn: { value: 0 }, night: { value: 0 }, shTex: { value: shTex },
        org: { value: new THREE.Vector2(vis.minX, vis.minY) }, span: { value: new THREE.Vector2(vis.w * 128, vis.h * 128) }, shOrg: { value: new THREE.Vector2(g.minX, g.minY) }, shSpan: { value: new THREE.Vector2(W, Hh) } };
      const terrainMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      terrainMat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, terrainU);
        sh.vertexShader = "varying vec2 vUv2; varying vec3 vW; varying vec3 vNw;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n vUv2 = uv; vNw = normal; vW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
        sh.fragmentShader = `uniform sampler2D gmap; uniform sampler2D fogTex; uniform sampler2D shTex; uniform float fogOn; uniform float night; uniform float hasMap; uniform sampler2D winTex; uniform float winOn; uniform vec4 winRect; uniform float mapPx;
          uniform vec2 org; uniform vec2 span; uniform vec2 shOrg; uniform vec2 shSpan; varying vec2 vUv2; varying vec3 vW; varying vec3 vNw;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
          ` + sh.fragmentShader.replace("#include <map_fragment>", `
            vec3 c = hasMap > 0.5 ? texture2D(gmap, vUv2).rgb : vec3(0.16, 0.22, 0.18);
            // the camera sits closer than the picture was made for: sharpen it against its own blur so edges of paths, stones and cliffs stay crisp
            if (hasMap > 0.5) { vec2 px = vec2(1.6 / mapPx); vec3 blur = (texture2D(gmap, vUv2 + vec2(px.x, 0.0)).rgb + texture2D(gmap, vUv2 - vec2(px.x, 0.0)).rgb + texture2D(gmap, vUv2 + vec2(0.0, px.y)).rgb + texture2D(gmap, vUv2 - vec2(0.0, px.y)).rgb) * 0.25; c = clamp(c + (c - blur) * 1.1, 0.0, 1.0); }
            if (winOn > 0.5) { vec2 wuv = (vUv2 - winRect.xy) / (winRect.zw - winRect.xy);
              if (wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0) { float e = min(min(wuv.x, 1.0 - wuv.x), min(wuv.y, 1.0 - wuv.y));
                vec3 hc = texture2D(winTex, wuv).rgb; c = mix(c, hc, smoothstep(0.0, 0.05, e)); } }
            if (vUv2.x < 0.0 || vUv2.x > 1.0 || vUv2.y < 0.0 || vUv2.y > 1.0) c = vec3(0.03, 0.04, 0.05);
            // the sharp picture paints the river as flat bright cyan; swap that for a dark, mottled riverbed so the 3D water on top does the colour
            if (mapPx > 3500.0) { float wet = smoothstep(0.12, 0.3, min(c.g, c.b) - c.r) * (1.0 - smoothstep(0.02, 0.12, c.g - c.b));
              vec3 bed = mix(vec3(0.1, 0.17, 0.17), vec3(0.2, 0.26, 0.23), grain(vW.xz * 1.7) * 0.6 + grain(vW.xz * 6.0) * 0.4);
              c = mix(c, bed, wet * 0.9); }
            // detail the picture cannot carry up close, by what the ground is: blades on grass, grit on dirt and paths, cracks on stone;
            // it fades out as the camera pulls back
            float g2 = grain(vW.xz * 3.1) * 0.6 + grain(vW.xz * 11.0) * 0.4;
            float near = 1.0 - smoothstep(18.0, 60.0, length(vViewPosition));
            float grass = smoothstep(0.02, 0.12, c.g - max(c.r, c.b)), dirt = smoothstep(0.02, 0.1, c.r - c.b) * (1.0 - grass), stone = clamp(1.0 - grass - dirt, 0.0, 1.0);
            float blades = grain(vec2(vW.x * 38.0, vW.z * 9.0)) * 0.5 + grain(vec2(vW.x * 9.0, vW.z * 38.0)) * 0.5, grit = grain(vW.xz * 31.0), crack = abs(grain(vW.xz * 4.0) - 0.5) * 2.0;
            float det = grass * (blades - 0.5) * 0.28 + dirt * (grit - 0.5) * 0.22 + stone * (smoothstep(0.0, 0.12, crack) - 0.6) * 0.18;
            c *= (0.93 + 0.14 * g2) * (1.0 + det * near);
            float lum = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(lum), c, 1.18);
            float steep = 1.0 - smoothstep(0.62, 0.9, normalize(vNw).y);
            vec3 rock = mix(vec3(0.23, 0.21, 0.2), vec3(0.4, 0.37, 0.33), grain(vec2(vW.x * 1.3 + vW.z * 1.3, vW.y * 7.0))); c = mix(c, rock * (0.75 + 0.5 * g2), steep * 0.85);
            c *= 0.84 + 0.16 * smoothstep(0.0, 2.6, vW.y);
            vec2 wp = vec2(vW.x * 100.0, -vW.z * 100.0);
            c *= mix(1.0, texture2D(shTex, (wp - shOrg) / shSpan).r, 0.85);
            if (fogOn > 0.5) c *= mix(0.32, 1.0, texture2D(fogTex, (wp - org) / span).r);
            c = mix(c, c * vec3(0.8, 0.92, 1.14), night);
            diffuseColor.rgb = c;`);
      };
      const terrain = new THREE.Mesh(geo, terrainMat); terrain.receiveShadow = true; scene.add(terrain);
      // the river: water just above the lowest ground. It is clear where it is shallow and deeper teal in the middle, ripples drift
      // downstream, foam rims the banks, and the sky and the sun show in it at a glancing angle. The ground heights go in as a small
      // texture so the shader knows how deep the water is at every point.
      const WATER_Y = relief ? relief.water * S : 0.36 * LV, HG = RG || g, hPx = new Uint8Array(HG.w * HG.h);
      for (let i = 0; i < hPx.length; i++) hPx[i] = Math.max(0, Math.min(255, Math.round((RH ? RH[i] * S : heights[i] * LV) / 8 * 255)));
      const hOrgU = { value: new THREE.Vector2(HG.minX + HG.edge / 2, HG.minY + HG.edge / 2) }, hSpanU = { value: new THREE.Vector2((HG.w - 1) * HG.edge, (HG.h - 1) * HG.edge) };
      const hTex = new THREE.DataTexture(hPx, HG.w, HG.h, THREE.RedFormat, THREE.UnsignedByteType); hTex.magFilter = hTex.minFilter = THREE.LinearFilter; hTex.needsUpdate = true;
      // the props' contact shading needs the lowest ground within about 100 units of each spot
      if (RG && RH) { const w = RG.w, h = RG.h, R = 3, a = new Int16Array(w * h), lo = new Uint8Array(w * h);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let mn = 32767; for (let k = Math.max(0, i - R); k <= Math.min(w - 1, i + R); k++) mn = Math.min(mn, RH[j * w + k]); a[j * w + i] = mn; }
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let mn = 32767; for (let k = Math.max(0, j - R); k <= Math.min(h - 1, j + R); k++) mn = Math.min(mn, a[k * w + i]); lo[j * w + i] = Math.max(0, Math.min(255, Math.round(mn * S / 8 * 255))); }
        const t = new THREE.DataTexture(lo, w, h, THREE.RedFormat, THREE.UnsignedByteType); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; propU.hMin.value = t; propU.hasLow.value = 1; undo.push(() => t.dispose()); }
      const waterMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
        uniforms: { time: { value: 0 }, night: { value: 0 }, hTex: { value: hTex }, hOrg: hOrgU, hSpan: hSpanU,
          waterY: { value: WATER_Y }, sunDir: { value: SUN_DIR }, rich: { value: hq ? 1 : 0 } },
        vertexShader: `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
        fragmentShader: `uniform float time; uniform float night; uniform sampler2D hTex; uniform vec2 hOrg; uniform vec2 hSpan; uniform float waterY; uniform vec3 sunDir; uniform float rich; varying vec3 vW;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
          float waves(vec2 p) { vec2 flow = vec2(0.55, 0.32) * time;
            return grain(p * 1.3 - flow) * 0.5 + grain(p * 2.9 - flow * 1.6 + 7.0) * 0.3 + grain(p * 6.1 - flow * 2.3 + 3.0) * 0.2; }
          void main() {
            vec2 gw = vec2(vW.x * 100.0, -vW.z * 100.0); float ground = texture2D(hTex, (gw - hOrg) / hSpan).r * 8.0, depth = waterY - ground;
            if (depth < -0.02) discard;
            vec2 p = vW.xz; float e = 0.06, h0 = waves(p), hx = waves(p + vec2(e, 0.0)), hz = waves(p + vec2(0.0, e));
            vec3 n = normalize(vec3((h0 - hx) * (rich > 0.5 ? 2.4 : 1.6), 1.0, (h0 - hz) * (rich > 0.5 ? 2.4 : 1.6)));
            vec3 v = normalize(cameraPosition - vW); float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
            float deep = smoothstep(0.0, 0.55, depth);
            vec3 c = mix(vec3(0.07, 0.3, 0.34), vec3(0.03, 0.16, 0.23), deep) * (0.8 + 0.4 * h0);
            c = mix(c, vec3(0.45, 0.62, 0.72), fres * 0.3);   // a little sky at grazing angles
            float sp = pow(max(dot(reflect(-sunDir, n), v), 0.0), 90.0); c += vec3(1.0, 0.93, 0.8) * sp * 0.7;
            // foam where the water thins out at the bank, broken up so it reads as froth and drifts with the current
            float foam = (1.0 - smoothstep(0.03, 0.2, depth)) * smoothstep(0.35, 0.7, grain(p * 7.0 - vec2(0.55, 0.32) * time * 1.4) * 0.6 + grain(p * 15.0 + time * 0.3) * 0.4);
            c = mix(c, vec3(0.92, 0.96, 0.95), foam * 0.85);
            c = mix(c, c * vec3(0.5, 0.62, 0.98), night);
            gl_FragColor = vec4(c, clamp(0.2 + deep * 0.14 + fres * 0.15 + foam * 0.5 + sp, 0.0, 0.9) * smoothstep(-0.02, 0.04, depth));
            #include <tonemapping_fragment>
            #include <colorspace_fragment> }` });
      const water = new THREE.Mesh(new THREE.PlaneGeometry(W * S, Hh * S), waterMat); water.rotation.x = -Math.PI / 2; water.position.set((g.minX + W / 2) * S, WATER_Y, -(g.minY + Hh / 2) * S); scene.add(water);

      // ---- trees: full round broadleaf crowns on the Radiant side, red-brown autumn ones on the Dire side; a cut tree shrinks to nothing until it regrows ----
      const nTrees = world.trees.length / 2, cA = new THREE.Color(), cB = new THREE.Color();
      // a clump of leaves: a lumpy ball with normals pointing out from its middle, as game foliage is lit, darker underneath and sunlit on top
      const clump = (r: number, x: number, y: number, z: number, lo: string, hi: string, seed: number) => {
        const geo2 = new THREE.IcosahedronGeometry(r, 1), p = geo2.attributes.position, n = p.count, nor = new Float32Array(n * 3), c = new Float32Array(n * 3); cA.set(lo); cB.set(hi);
        for (let i = 0; i < n; i++) {
          let vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i); const bump = 1 + 0.18 * Math.sin(vx * 6.1 + seed) * Math.sin(vz * 5.3 + seed * 2.1) * Math.sin(vy * 4.7 + seed);
          vx *= bump; vy *= bump * 0.86; vz *= bump; p.setXYZ(i, vx + x, vy + y, vz + z);
          const l = Math.hypot(vx, vy + 0.3 * r, vz) || 1; nor[i * 3] = vx / l; nor[i * 3 + 1] = (vy + 0.3 * r) / l; nor[i * 3 + 2] = vz / l;
          const u = Math.min(1, Math.max(0, vy / r * 0.5 + 0.5)), k = u * u * (3 - 2 * u), cc = cA.clone().lerp(cB, k); c[i * 3] = cc.r; c[i * 3 + 1] = cc.g; c[i * 3 + 2] = cc.b;
        }
        geo2.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); geo2.setAttribute("color", new THREE.BufferAttribute(c, 3)); return geo2;
      };
      const trunk = (r0: number, r1: number, h: number, hex: string) => { const t2 = new THREE.CylinderGeometry(r0, r1, h, 6).toNonIndexed(); t2.translate(0, h / 2, 0); cA.set(hex); const n = t2.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const k = 0.6 + 0.4 * (t2.attributes.position.getY(i) / h); c[i * 3] = cA.r * k; c[i * 3 + 1] = cA.g * k; c[i * 3 + 2] = cA.b * k; } t2.setAttribute("color", new THREE.BufferAttribute(c, 3)); return t2; };
      const radGeo = mergeGeometries([trunk(0.11, 0.2, 1.6, "#4a3424"), clump(1.0, 0, 1.95, 0, "#0c240e", "#2f5a1c", 1), clump(0.74, 0.5, 2.45, 0.25, "#10290f", "#3d6b22", 2),
        clump(0.7, -0.45, 2.55, -0.3, "#10290f", "#3d6b22", 3), clump(0.66, 0.1, 2.5, -0.6, "#0e260e", "#36631f", 4), clump(0.56, 0.05, 3.15, 0.05, "#16331a", "#557f2a", 5)]) as T.BufferGeometry;
      const direGeo = mergeGeometries([trunk(0.1, 0.22, 2.0, "#2e2420"), clump(0.8, 0.25, 2.1, 0.1, "#150b0a", "#40201a", 6), clump(0.64, -0.5, 2.55, -0.15, "#180c0a", "#4a241c", 7),
        clump(0.58, 0.45, 2.75, -0.4, "#180c0a", "#522a1e", 8), clump(0.48, -0.05, 3.25, 0.3, "#1e100c", "#5e3222", 9)]) as T.BufferGeometry;
      // leaves: a painted pattern of light and dark dabs (drawn here, no game art) so a crown reads as foliage, not as a smooth ball
      const leafCan = document.createElement("canvas"); leafCan.width = leafCan.height = 256;
      { const c2 = leafCan.getContext("2d")!, rr = (n: number) => { const v = Math.sin(n * 91.7 + 13.1) * 43758.5453; return v - Math.floor(v); };
        c2.fillStyle = "#5a5a5a"; c2.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 1500; i++) { const x = rr(i) * 256, y = rr(i + 0.37) * 256, w = 5 + rr(i + 0.71) * 9, tone = i < 500 ? 40 + rr(i + 0.11) * 60 : 120 + rr(i + 0.53) * 135, a = rr(i + 0.9) * 3.14;
          c2.fillStyle = `rgb(${tone | 0},${tone | 0},${tone | 0})`;
          for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) { c2.beginPath(); c2.ellipse(x + ox, y + oy, w, w * 0.45, a, 0, 6.283); c2.fill(); } } }
      const leafTex = new THREE.CanvasTexture(leafCan); leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping; leafTex.repeat.set(3, 2); leafTex.colorSpace = THREE.SRGBColorSpace; leafTex.anisotropy = 4;
      const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: leafTex }), wind = { value: 0 };
      treeMat.onBeforeCompile = (sh) => { sh.uniforms.wind = wind; sh.vertexShader = "uniform float wind;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n float sway = sin(wind * 1.4 + instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7) * 0.03 * position.y * position.y; transformed.x += sway; transformed.z += sway * 0.6;"); };
      // which side a tree belongs to: first a guess from the map's diagonal, then read off the map picture itself (Radiant ground is green, Dire ground is red and grey)
      const direTree = new Uint8Array(nTrees); for (let i = 0; i < nTrees; i++) direTree[i] = world.trees[i * 2] + world.trees[i * 2 + 1] > 0 ? 1 : 0;
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
      const treePos: T.Vector3[] = [], treeScale: number[] = [], treeQ: T.Quaternion[] = [], treeIdx: number[] = [], treeCol: T.Color[] = [];
      for (let i = 0; i < nTrees; i++) {
        const x = world.trees[i * 2], y = world.trees[i * 2 + 1], r = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1, r2 = Math.abs(Math.sin(i * 78.233) * 12345.678) % 1;
        treePos.push(at(x, y)); treeScale.push(0.66 + r * 0.3); treeCol.push(new THREE.Color(0.82 + r2 * 0.3, 0.86 + r * 0.22, 0.8 + r2 * 0.2).multiplyScalar(2.1));   // x2.1 makes up for the leaf pattern, which is mid-grey on average   // a little variety from tree to tree
        treeQ.push(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r * 6.28));
      }
      // a kind of tree is one or more meshes drawn together; each side of the map has a few kinds and every tree picks one
      type TreeKind = { parts: { geo: T.BufferGeometry; mat: T.Material }[]; k: number; tint: boolean };
      const treeKinds: [TreeKind[], TreeKind[]] = [[{ parts: [{ geo: radGeo, mat: treeMat }], k: 1, tint: true }], [{ parts: [{ geo: direGeo, mat: treeMat }], k: 1, tint: true }]];
      let treeMeshes: T.InstancedMesh[] = []; const treeOf: T.InstancedMesh[][] = [], treeK: number[] = [];
      const buildTrees = () => {
        for (const m of treeMeshes) { scene.remove(m); m.dispose(); } treeMeshes = [];
        for (let side = 0; side < 2; side++) treeKinds[side].forEach((kind, ki) => {
          // the map is cut into squares and each square's trees are drawn as one batch, so the squares the camera cannot see (most of them) are skipped
          const cells = new Map<number, number[]>(); for (let i = 0; i < nTrees; i++) if (direTree[i] === side && i % treeKinds[side].length === ki) { const c = treeCell[i], l = cells.get(c); if (l) l.push(i); else cells.set(c, [i]); }
          for (const mine of cells.values()) {
            const meshes = kind.parts.map((pt) => { const m = new THREE.InstancedMesh(pt.geo, pt.mat, mine.length); m.castShadow = hq && !kind.tint; return m; });
            mine.forEach((i, j) => { treeOf[i] = meshes; treeIdx[i] = j; treeK[i] = treeScale[i] * kind.k;
              for (const m of meshes) { if (kind.tint) m.setColorAt(j, treeCol[i]); m.setMatrixAt(j, m4.compose(treePos[i], treeQ[i], v3t.set(treeK[i], treeK[i], treeK[i]))); } });
            for (const m of meshes) { m.computeBoundingSphere(); m.boundingSphere!.radius += 0.5;   // measured with every tree standing, plus room for the sway
              for (const i of mine) if (wasDown[i]) m.setMatrixAt(treeIdx[i], m4.compose(treePos[i], treeQ[i], v3t.set(0.001, 0.001, 0.001)));
              scene.add(m); treeMeshes.push(m); }
          }
        });
        dirty = 4;
      };
      const v3t = new THREE.Vector3(), wasDown = new Uint8Array(nTrees), treeCell = new Uint16Array(nTrees);
      { const CELLS = 10; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const q of treePos) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
        for (let i = 0; i < nTrees; i++) treeCell[i] = Math.min(CELLS - 1, Math.floor(((treePos[i].x - x0) / (x1 - x0 + 1e-6)) * CELLS)) * CELLS + Math.min(CELLS - 1, Math.floor(((treePos[i].z - z0) / (z1 - z0 + 1e-6)) * CELLS)); }
      buildTrees();
      onMapImage = (img) => {
        if (!backdrop) return;
        const N = 1024, cv = document.createElement("canvas"); cv.width = cv.height = N; const cx2 = cv.getContext("2d", { willReadFrequently: true }); if (!cx2) return;
        cx2.drawImage(img, 0, 0, N, N); const px = cx2.getImageData(0, 0, N, N).data; let changed = 0;
        for (let i = 0; i < nTrees; i++) {
          const u = (world.trees[i * 2] - backdrop.x0) / backdrop.w, v = (world.trees[i * 2 + 1] - backdrop.y0) / backdrop.h; if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          let rs = 0, gs = 0; const X = Math.round(u * (N - 1)), Y = Math.round((1 - v) * (N - 1));
          for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) { const xx = Math.min(N - 1, Math.max(0, X + dx)), yy = Math.min(N - 1, Math.max(0, Y + dy)), o = (yy * N + xx) * 4; rs += px[o]; gs += px[o + 1]; }
          let bs = 0; for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) { const xx = Math.min(N - 1, Math.max(0, X + dx)), yy = Math.min(N - 1, Math.max(0, Y + dy)); bs += px[(yy * N + xx) * 4 + 2]; }
          // clearly green is Radiant, clearly red is Dire; grey or blue ground keeps the guess from the diagonal
          const d2 = gs > rs * 1.04 && gs > bs * 1.1 ? 0 : rs > gs * 1.04 ? 1 : direTree[i]; if (d2 !== direTree[i]) { direTree[i] = d2; changed++; }
        }
        if (changed) { buildTrees(); paintShade(null); }
      };
      const paintShade = (down: Uint8Array | null) => {
        shCtx.fillStyle = "#fff"; shCtx.fillRect(0, 0, SHN, SHN);
        for (let i = 0; i < nTrees; i++) { if (down && down[i]) continue;
          const k = treeScale[i], x = world.trees[i * 2] + 95 * k, y = world.trees[i * 2 + 1] + 70 * k, px = ((x - g.minX) / W) * SHN, py = (1 - (y - g.minY) / Hh) * SHN, rp = ((165 * k) / W) * SHN;
          shCtx.drawImage(blobC, px - rp, py - rp, rp * 2, rp * 2); }
        shTex.needsUpdate = true;
      };
      paintShade(null);
      if (mapImage) onMapImage(mapImage);
      // the game's own trees, when they have been published: they replace the drawn ones as soon as they arrive
      { const names = [["tree_radiant_1", "tree_radiant_2", "tree_radiant_3"], ["tree_dire_1", "tree_dire_2", "tree_dire_3"]].map((l) => l.filter((n) => store?.units.includes(n)));
        if (names[0].length && names[1].length) Promise.all(names.map((l) => Promise.all(l.map((n) => loadModel(n))))).then((got) => {
          if (dead) return; const TREE_K = (1 / 0.0254) * S * 0.54;   // the tree files are about three times the size the map uses them at
          const kinds = got.map((l) => l.filter((m): m is Model => !!m).map((m): TreeKind => {
            m.scene.updateMatrixWorld(true); const parts: TreeKind["parts"] = [];
            m.scene.traverse((o) => { const me = o as T.Mesh; if (!me.isMesh) return;
              const src = me.geometry, geo2 = new THREE.BufferGeometry(), n = src.attributes.position.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), tmp = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(me.matrixWorld);
              for (let i = 0; i < n; i++) { tmp.fromBufferAttribute(src.attributes.position, i).applyMatrix4(me.matrixWorld); pos.set([tmp.x, tmp.y, tmp.z], i * 3); if (src.attributes.normal) { tmp.fromBufferAttribute(src.attributes.normal, i).applyMatrix3(nm).normalize(); nor.set([tmp.x, tmp.y, tmp.z], i * 3); } }
              geo2.setAttribute("position", new THREE.BufferAttribute(pos, 3)); if (src.attributes.normal) geo2.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); else geo2.computeVertexNormals();
              if (src.attributes.uv) geo2.setAttribute("uv", src.attributes.uv); geo2.setIndex(src.index);
              const mat = (me.material as T.MeshStandardMaterial).clone(); mat.side = THREE.DoubleSide; mat.alphaTest = 0.45; mat.transparent = false; mat.emissiveIntensity = 0.3;
              parts.push({ geo: geo2, mat }); });
            return { parts, k: TREE_K, tint: false }; }));
          if (kinds[0].length && kinds[1].length) { treeKinds[0] = kinds[0]; treeKinds[1] = kinds[1]; buildTrees(); }
        }); }

      // soft round shadows under heroes and animated creeps, health bars over creeps, a ring under the selected hero
      const dot = document.createElement("canvas"); dot.width = dot.height = 64;
      { const c2 = dot.getContext("2d")!, gr = c2.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.45, "rgba(255,255,255,.55)"); gr.addColorStop(1, "rgba(255,255,255,0)"); c2.fillStyle = gr; c2.fillRect(0, 0, 64, 64); }
      const softTex = new THREE.CanvasTexture(dot);
      // effect textures, drawn here (no game art): a glowing ring with a faint fill, and a beam that fades upwards in streaks
      const ringCan = document.createElement("canvas"); ringCan.width = ringCan.height = 256;
      { const c2 = ringCan.getContext("2d")!, gr = c2.createRadialGradient(128, 128, 0, 128, 128, 128);
        gr.addColorStop(0, "rgba(255,255,255,0.015)"); gr.addColorStop(0.62, "rgba(255,255,255,0.035)"); gr.addColorStop(0.84, "rgba(255,255,255,0.3)"); gr.addColorStop(0.95, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)");
        c2.fillStyle = gr; c2.fillRect(0, 0, 256, 256); }
      const ringTex = new THREE.CanvasTexture(ringCan);
      const beamCan = document.createElement("canvas"); beamCan.width = 64; beamCan.height = 256;
      { const c2 = beamCan.getContext("2d")!;
        for (let x = 0; x < 64; x++) { const k = 0.45 + 0.55 * Math.abs(Math.sin(x * 0.61) * Math.cos(x * 0.23)); const gr = c2.createLinearGradient(0, 256, 0, 0); gr.addColorStop(0, `rgba(255,255,255,${k})`); gr.addColorStop(0.35, `rgba(255,255,255,${k * 0.55})`); gr.addColorStop(1, "rgba(255,255,255,0)"); c2.fillStyle = gr; c2.fillRect(x, 0, 1, 256); } }
      const beamTex = new THREE.CanvasTexture(beamCan);
      const glowMat = (map: T.Texture, color?: number) => new THREE.MeshBasicMaterial({ map, color: color ?? 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const SHADOWS = 12 + CREEP_MODELS, shadowGeo = new THREE.CircleGeometry(1.25, 18); shadowGeo.rotateX(-Math.PI / 2);
      const shadows = new THREE.InstancedMesh(shadowGeo, new THREE.MeshBasicMaterial({ color: 0x000000, map: softTex, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), SHADOWS); shadows.frustumCulled = false; scene.add(shadows);
      const bars = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.11), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }), CREEP_MODELS + 4); bars.frustumCulled = false; bars.renderOrder = 5; scene.add(bars);
      const barCol = [new THREE.Color(0x4fd67a), new THREE.Color(0xff5a47), new THREE.Color(0xf0c850)];
      const selRing = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.12, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })); selRing.rotation.x = -Math.PI / 2; selRing.visible = false; scene.add(selRing);
      const log = treeLog(d, world), down = new Uint8Array(nTrees);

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
        const b = { s, grp, gem, model: null as T.Object3D | null, shapes: [...grp.children] };
        const key = `${s.kind}_${s.team === 2 ? "radiant" : "dire"}`;
        if (store?.units.includes(key)) loadModel(key).then((m) => {
          if (dead || !m) return;
          const a = actor(m, MODEL_K * (s.kind === "tower" ? 1.15 : 0.95), true); a.root.position.copy(at(s.x, s.y)); scene.add(a.root); play(a, "idle"); dirty = 4;
          b.model = a.root; for (const o of b.shapes) o.visible = false;
          if (hq && backdrop) a.root.traverse((o) => { for (const mm of ([] as T.Material[]).concat((o as T.Mesh).material || [])) if ((mm as T.MeshStandardMaterial).isMeshStandardMaterial) groundLit(mm as T.MeshStandardMaterial); if ((o as T.Mesh).isMesh) o.receiveShadow = true; });
        });
        return b;
      });

      // ---- creeps and wards: instanced ----
      const CREEP_MAX = 420, creepGeo = new THREE.ConeGeometry(0.28, 0.75, 5); creepGeo.translate(0, 0.38, 0);
      const creeps = new THREE.InstancedMesh(creepGeo, new THREE.MeshLambertMaterial({ flatShading: true }), CREEP_MAX); creeps.frustumCulled = false; scene.add(creeps);
      const creepCol = [new THREE.Color(0x78e696), new THREE.Color(0xff826e), new THREE.Color(0xf0c850), new THREE.Color(0xff7b72), new THREE.Color(0xd2a8ff)];
      const WARD_MAX = 80, wardGeo = new THREE.CylinderGeometry(0.1, 0.16, 1.1, 5); wardGeo.translate(0, 0.55, 0);
      const wards = new THREE.InstancedMesh(wardGeo, new THREE.MeshLambertMaterial({ emissive: 0x333333 }), WARD_MAX); wards.frustumCulled = false; scene.add(wards);
      // animated creep models for the creeps nearest the camera: a small pool per kind, handed out by creep id
      const creepSrc: Record<string, Model> = {}, creepPool: Record<string, Actor[]> = {}, creepOwner = new Map<number, Actor>();
      for (const k of ["creep_radiant_melee", "creep_radiant_ranged", "creep_radiant_siege", "creep_dire_melee", "creep_dire_ranged", "creep_dire_siege", "roshan", "courier_radiant", "courier_dire"]) if (store?.units.includes(k)) loadModel(k).then((m) => { if (m && !dead) { creepSrc[k] = m; dirty = 4; } });
      // neutral models are fetched the first time one of them comes near the camera
      const asked = new Set<string>();
      const need = (k: string) => { if (asked.has(k) || !store?.units.includes(k)) return; asked.add(k); loadModel(k).then((m) => { if (m && !dead) { creepSrc[k] = m; dirty = 4; } }); };
      const takeCreep = (id: number, key: string, size = 0): Actor | null => {
        const have = creepOwner.get(id); if (have) return have;
        const src = creepSrc[key]; if (!src) { if (size) need(key); return null; }
        const pk = size ? key + "@" + size : key, pool = creepPool[pk] || (creepPool[pk] = []);
        let a = pool.find((x) => !x.root.visible);
        if (!a) { if (pool.length >= CREEP_MODELS) return null; a = actor(src, size ? MODEL_K * 0.75 * size : key === "roshan" ? MODEL_K * 0.95 : key.endsWith("siege") ? MODEL_K * 0.62 : key.startsWith("courier") ? MODEL_K * 0.6 : MODEL_K * 0.7, true); a.root.rotation.order = "YXZ"; scene.add(a.root); pool.push(a); }
        a.root.visible = true; a.root.userData.id = id; creepOwner.set(id, a); return a;
      };
      const yQ = new THREE.Quaternion(), tiltQ = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0);
      const obsCol = new THREE.Color(0xf2cc60), senCol = new THREE.Color(0x58a6ff), one = new THREE.Vector3(1, 1, 1), v3 = new THREE.Vector3();

      // ---- heroes: a base and pillar in the scene, the portrait as a page element above it ----
      const heroes = d.heroes.map((h) => {
        const c = teamCol(h.team), grp = new THREE.Group();
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.22, 16), new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.35 })); base.position.y = 0.11;
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 3), new THREE.MeshLambertMaterial({ color: 0xffffff })); nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.14, 0.92);   // points the way the hero moves
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, TOKEN_H, 5), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.7 })); pole.position.y = TOKEN_H / 2;
        const veil = new THREE.Mesh(new THREE.SphereGeometry(1.25, 14, 10), new THREE.MeshBasicMaterial({ color: 0xc58bff, transparent: true, opacity: 0.22, depthWrite: false })); veil.position.y = 1.0; veil.visible = false;
        // under a model the solid base gives way to a thin team ring, as in the game
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 0.98, 30), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07; ring.visible = false;
        grp.add(base, nose, pole, veil, ring); scene.add(grp);
        const tag = document.createElement("button"); tag.className = `tag3d ${h.team === 2 ? "rad" : "dire"}`; tag.title = heroShort(h.name);
        tag.innerHTML = `<img src="${heroIcon(h.name)}" alt="${heroShort(h.name)}" draggable="false"><span class="plate"><b></b><span><i><u></u></i><em><u></u></em></span></span>`;
        tag.onclick = () => props.current.onSelect(h.slot); tagBox.appendChild(tag);
        const H = { h, grp, veil, tag, bar: tag.querySelector("i u") as HTMLElement, mana: tag.querySelector("em u") as HTMLElement, lv: tag.querySelector("b") as HTMLElement, lvNow: -1, last: new THREE.Vector3(), yaw: 0, actor: null as Actor | null, marks: [nose, pole, base], ring, frames: 0, clip: "", seen: new Set<string>(), castDone: -1 };
        const key = h.name.replace("npc_dota_hero_", "");
        if (store?.heroes.includes(key)) loadModel(key).then((m) => {
          if (dead || !m) return;
          H.actor = actor(m, MODEL_K); grp.add(H.actor.root); play(H.actor, "idle"); for (const o of H.marks) o.visible = false; H.ring.visible = true; tag.classList.add("modeled"); dirty = 60;   // the model replaces the pointer and pole; the team ring stays
        });
        return H;
      });

      // ---- casts: a ring where an ability landed, fading out ----
      const casts = d.events.filter((e) => e.type === "ability" && e.hero >= 0);
      const discGeo = new THREE.CircleGeometry(1, 64);
      const rings = Array.from({ length: 30 }, () => { const r = new THREE.Mesh(discGeo, glowMat(ringTex)); r.rotation.x = -Math.PI / 2; r.visible = false; scene.add(r); return r; });

      const flashes = Array.from({ length: 4 }, () => { const r = new THREE.Mesh(discGeo, glowMat(ringTex, 0xbfe9ff)); r.rotation.x = -Math.PI / 2; r.visible = false; scene.add(r); return r; });
      // attacks and spells in flight: one glowing ball each; a pillar of light where a spell lands
      const SHOTS = 56, shots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }), SHOTS); shots.frustumCulled = false; scene.add(shots);
      const burstGeo = new THREE.CylinderGeometry(0.75, 1.15, 3.4, 18, 1, true); burstGeo.translate(0, 1.7, 0);
      const bursts = Array.from({ length: 22 }, () => { const b = new THREE.Mesh(burstGeo, glowMat(beamTex)); b.visible = false; scene.add(b); return b; });
      // the colour of a spell, from what its name says it is made of; the caster's side when the name says nothing
      const ELEMENT: [RegExp, number][] = [[/fire|flame|burn|lava|dragon|lina|ember|phoenix|sun|meteor|inferno|doom|scorch|laguna/, 0xff7a2e], [/frost|ice|cold|crystal|lich|winter|chill|freez|snow|tusk/, 0x7fe3ff],
        [/lightning|zuus|storm|static|thunder|razor|arc_|bolt|shock|disruptor|electric/, 0xa9c8ff], [/poison|venom|viper|acid|plague|toxic|nether|pugna|necro|decay|rot/, 0x7dff6b],
        [/shadow|void|dark|night|death|soul|curse|hex|spectre|bane|terror|demon|warlock|enigma|black/, 0xb07cff], [/heal|holy|purif|omni|light|chen|oracle|guardian|bless|mend|salve|dazzle|grave/, 0xffe9b0]];
      const spellCol = new Map<string, T.Color>(), colorOf = (name: string, team: number) => { let c = spellCol.get(name + team); if (!c) { const m = ELEMENT.find(([re]) => re.test(name)); c = new THREE.Color(m ? m[1] : TEAM_COLOR[team] || "#ffffff"); spellCol.set(name + team, c); } return c; };
      // signature spells: standing domes, plus the level each hero was last seen at (for the level-up flash)
      // a dome is a shell of light: nearly clear in the middle, bright at its edge and where it meets the ground, with bands running round it
      const domeMat = () => new THREE.ShaderMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { col: { value: new THREE.Color() }, op: { value: 0 }, time: { value: 0 } },
        vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP; void main() { vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; vP = position; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform vec3 col; uniform float op; uniform float time; varying vec3 vN; varying vec3 vV; varying vec3 vP;
          void main() { float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); float rim = pow(f, 2.4);
            float band = 0.5 + 0.5 * sin(vP.y * 22.0 - time * 5.0 + atan(vP.z, vP.x) * 4.0); float foot = 1.0 - smoothstep(0.0, 0.14, vP.y);
            float a = (0.015 + rim * 0.42 + band * band * 0.04 + foot * 0.3) * op; gl_FragColor = vec4(col * a * 1.3, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment> }` });
      const domes = Array.from({ length: 4 }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 18, 0, Math.PI * 2, 0, Math.PI / 2), domeMat()); m.visible = false; scene.add(m); return m; });
      const thin = Array.from({ length: 26 }, () => { const m = new THREE.Mesh(discGeo, glowMat(ringTex)); m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); return m; });
      const sigs = casts.filter((e) => e.name && SIGNATURE[e.name]), sigCol = new Map<number, T.Color>(), levelWas = d.heroes.map(() => 0), levelAt = d.heroes.map(() => -99), lvlCol = new THREE.Color(0xffd86a);
      // fireflies over the Radiant half of the map, embers over the Dire half: they drift around wherever the camera is
      const MOTES = 70, mPos = new Float32Array(MOTES * 3), mCol = new Float32Array(MOTES * 3), mGeo = new THREE.BufferGeometry();
      mGeo.setAttribute("position", new THREE.BufferAttribute(mPos, 3)); mGeo.setAttribute("color", new THREE.BufferAttribute(mCol, 3));
      const motes = new THREE.Points(mGeo, new THREE.PointsMaterial({ size: 0.34, map: softTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); motes.frustumCulled = false; scene.add(motes);
      const dayHemi = new THREE.Color(0xb8d2ff), nightHemi = new THREE.Color(0xa2acc8), daySun = new THREE.Color(0xffe0b0), nightSun = new THREE.Color(0xb4c0e0), dayRim = new THREE.Color(0xffe2b8), nightRim = new THREE.Color(0x9fc0ff);
      const shotCol = [new THREE.Color(0xc9ffd9), new THREE.Color(0xffd0c8), new THREE.Color(0xffffff)], from3 = new THREE.Vector3(), to3 = new THREE.Vector3();
      // what a spectator's screen adds: the icon of the spell just cast, and the gold of a last hit
      const castTags = Array.from({ length: 6 }, () => { const e = document.createElement("span"); e.className = "cast3d"; e.style.display = "none"; const img = document.createElement("img"); img.alt = ""; img.draggable = false; img.onerror = () => { e.style.visibility = "hidden"; }; img.onload = () => { e.style.visibility = ""; }; e.appendChild(img); tagBox.appendChild(e); return { e, img, name: "" }; });
      const pops = Array.from({ length: 8 }, () => { const e = document.createElement("span"); e.className = "pop3d"; e.style.display = "none"; tagBox.appendChild(e); return { e, text: "" }; });
      // sparks: every hit, spell, last hit and kill throws a few glowing motes; all of them are one draw call
      const MAXP = 720, pPos = new Float32Array(MAXP * 3), pCol = new Float32Array(MAXP * 3), pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage)); pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
      const sparks = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.62, map: softTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); sparks.frustumCulled = false; scene.add(sparks);
      const rnd = (s2: number) => { const v = Math.sin(s2 * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
      const goldCol = new THREE.Color(0xffd35a), whiteCol = new THREE.Color(0xffffff), bloodCol = new THREE.Color(0xff4a3a), rubbleCol = new THREE.Color(0xc9b08a);
      const dmgs = Array.from({ length: 6 }, () => { const e = document.createElement("span"); e.className = "dmg3d"; e.style.display = "none"; tagBox.appendChild(e); return { e, text: "" }; });
      const killList = d.events.filter((e) => e.type === "kill" && e.target >= 0 && !e.extra?.includes("reincarnated"));
      let shake = 0; const shakeOff = new THREE.Vector3();
      let composer: InstanceType<typeof EffectComposer> | null = null, bloom: InstanceType<typeof UnrealBloomPass> | null = null;
      const makePost = () => {
        // the composer's own targets skip the canvas antialias, so give them 4x MSAA (WebGL2) or edges go jagged whenever bloom is on
        const db = renderer.getDrawingBufferSize(new THREE.Vector2());
        composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(db.x, db.y, { type: THREE.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? 4 : 0 }));
        composer.addPass(new RenderPass(scene, camera));
        bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.45, 0.9); composer.addPass(bloom); composer.addPass(new OutputPass());
        composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } },
          vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); vec3 k = c.rgb;
            k = mix(vec3(dot(k, vec3(0.299, 0.587, 0.114))), k, 1.08); k = (k - 0.5) * 1.05 + 0.5;
            vec2 d = (vUv - 0.5) * vec2(1.0, 0.8); k *= mix(0.82, 1.0, smoothstep(0.78, 0.22, length(d))); gl_FragColor = vec4(k, c.a); }` }));
        undo.push(() => composer?.dispose());
      };
      if (hq) makePost();
      // blob shadows stay as contact shade under units; lighter when the sun casts real ones
      (shadows.material as T.MeshBasicMaterial).opacity = hq ? 0.38 : 0.62;
      const stepDown = () => {
        if (composer) { composer.dispose(); composer = null; bloom = null; }
        else if (hq) { hq = false; sun.castShadow = false; renderer.shadowMap.enabled = false; (shadows.material as T.MeshBasicMaterial).opacity = 0.62; }
        else if (dprCap > 1.25) { dprCap = 1.25; renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap)); resize(); }
        dirty = 3;
      };
      let slowSum = 0, slowN = 0, lastDrawn = 0;
      const resize = () => { const r = el.getBoundingClientRect(); if (!r.width) return; renderer.setSize(r.width, r.height, false); composer?.setSize(r.width, r.height); renderer.domElement.style.width = r.width + "px"; renderer.domElement.style.height = r.height + "px"; camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); dirty = 3; };
      resize(); const ro = new ResizeObserver(resize); ro.observe(el);
      // ?debug3d exposes the scene to the console for checking animations by hand
      if (new URLSearchParams(window.location.search).has("debug3d")) (window as unknown as Record<string, unknown>).__v3d = { scene, camera, heroes, controls, renderer, get eng() { return eng; }, seek: (t: number) => props.current.onSeek(t), get frames() { return frameNo; }, go: (x: number, y: number) => { setAuto(false); setLock(false); camRef.current.go = [x, y]; }, propU, bldU, buildings: () => buildings, poke: () => { dirty = 3; } };

      // The engine holds the state of every unit; this loop only draws it. A frame is skipped outright when nothing
      // has changed (replay paused, camera at rest), which is most of the time on a phone someone is reading.
      let eng = new ReplayEngine(d, props.current.smokes), engFor = props.current.d;
      let prevT = props.current.getT(), lastP = 0, wasAuto = 1;
      let visT = -1e9, visTeam = 0, treeT = -1e9, lastT = NaN, lastNow = performance.now(), lastReal = lastNow, lastSel: number | null = -2, lastTeam = -1, frameNo = 0;
      const order: number[] = [], far = new Float32Array(2048), here = new THREE.Vector3(), p3 = new THREE.Vector3(), sc = new THREE.Vector3();
      let stamp = new Int32Array(d.creeps.start.length);
      const setAt = (v: T.Vector3, x: number, y: number, up = 0) => v.set(x * S, groundY(x, y) + up, -y * S);
      const byDist = (a: number, b: number) => far[a] - far[b], clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      const frame = () => {
        raf = requestAnimationFrame(frame);
        if (document.hidden) return;   // nothing to draw for a tab nobody is looking at
        const P = props.current, t = P.getT(), sel = P.getSel(), vTeam = P.getVision() === "off" ? 0 : P.getVision() === "radiant" ? 2 : 3, now = performance.now();
        const moved = controls.update(), real = Math.min(0.1, (now - lastReal) / 1000); lastReal = now;
        if (t === lastT && sel === lastSel && vTeam === lastTeam && !moved && dirty <= 0 && P.d === engFor && (autoRef.current ? 1 : 0) + (lockRef.current ? 2 : 0) === wasAuto && !camRef.current.go) { lastNow = now; return; }
        if (dirty > 0) dirty--;
        // animations advance in real time while the replay is moving, and hold their pose while it is paused
        // animation time is replay time, so at 2x or 4x the legs keep up with the ground instead of skating over it
        const dt = t > lastT ? Math.min(0.25, t - lastT) : 0; lastNow = now; lastT = t; lastSel = sel; lastTeam = vTeam; frameNo++;
        const rect = el.getBoundingClientRect(); let sn = 0, bn = 0, shn = 0;
        // a ball on its way from one point to another; `ph` 0..1 is how far along it is
        const shoot = (x0: number, y0: number, up0: number, x1: number, y1: number, up1: number, ph: number, size: number, c: T.Color) => {
          if (shn >= SHOTS) return; setAt(from3, x0, y0, up0); setAt(to3, x1, y1, up1); from3.lerp(to3, ph); from3.y += Math.sin(ph * Math.PI) * 0.35;
          shots.setMatrixAt(shn, m4.compose(from3, q, sc.set(size, size, size))); shots.setColorAt(shn, c); shn++;
        };
        const frac = (v: number) => v - Math.floor(v); let pn2 = 0;
        // a burst of sparks `age` seconds after it started: they fly out, slow, and fall
        const burst = (x: number, y: number, up: number, seed: number, age: number, life: number, count: number, speed: number, c: T.Color, rise: number) => {
          if (age < 0 || age >= life) return; const f = 1 - age / life; setAt(to3, x, y, up);
          for (let k = 0; k < count && pn2 < MAXP; k++, pn2++) {
            const a = rnd(seed + k * 1.7) * 6.283, e = rnd(seed + k * 3.1), r = speed * (0.35 + 0.65 * rnd(seed + k * 5.3)) * age * (1 - 0.4 * (age / life));
            pPos[pn2 * 3] = to3.x + Math.cos(a) * r; pPos[pn2 * 3 + 1] = Math.max(to3.y - up + 0.05, to3.y + e * rise * age - 4.5 * age * age); pPos[pn2 * 3 + 2] = to3.z + Math.sin(a) * r;
            pCol[pn2 * 3] = c.r * f; pCol[pn2 * 3 + 1] = c.g * f; pCol[pn2 * 3 + 2] = c.b * f;
          }
        };
        // sounds only while the replay runs forward at a watchable speed; louder the nearer the camera
        const prev = prevT, fresh = P.playing && t > prev && t - prev < 1 && P.speed <= 4; prevT = t;
        const near = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x * S - controls.target.x, -y * S - controls.target.z) / 42);
        wind.value = t;
        // the creep layer arrives a moment after the heroes: take it in without rebuilding the scene
        if (P.d !== engFor) { engFor = P.d; eng = new ReplayEngine(P.d, P.smokes); stamp = new Int32Array(P.d.creeps.start.length); }
        eng.at(t);
        // trees
        if (log && Math.abs(t - treeT) > 0.4) {
          treeT = t; treesDown(log, world, t, down); let changed = false;
          for (let i = 0; i < nTrees; i++) if (down[i] !== wasDown[i]) { wasDown[i] = down[i]; const k = down[i] ? 0.001 : treeK[i]; for (const m of treeOf[i]) { m.setMatrixAt(treeIdx[i], m4.compose(treePos[i], treeQ[i], v3.set(k, k, k))); m.instanceMatrix.needsUpdate = true; } changed = true; }
          if (changed) paintShade(down);
        }
        // vision
        if (vTeam && (Math.abs(t - visT) > 0.3 || vTeam !== visTeam)) { visT = t; visTeam = vTeam; computeVision(vis, d, world, log ? down : null, vTeam, t); fogTex.needsUpdate = true; }
        terrainU.fogOn.value = vTeam ? 1 : 0; // day and night swap every five minutes; the light changes over ten seconds around each swap
        const cyc = t < 0 ? 0 : t % 600, nightAmt = t < 0 ? 0 : Math.min(1, Math.max(0, (cyc - 295) / 10)) * Math.min(1, Math.max(0, (605 - cyc) / 10)) + (cyc < 5 && t > 300 ? 1 - (cyc + 5) / 10 : 0);
        terrainU.night.value = nightAmt; waterMat.uniforms.night.value = 0.8 * nightAmt;
        hemi.color.copy(dayHemi).lerp(nightHemi, nightAmt); hemi.intensity = 1.15 + 0.2 * nightAmt; sun.color.copy(daySun).lerp(nightSun, nightAmt); sun.intensity = 3.3 - 0.9 * nightAmt;
        rimU.value.copy(dayRim).lerp(nightRim, nightAmt); rimK.value = 0.75 + 0.25 * nightAmt; waterMat.uniforms.time.value = t;

        // buildings
        for (const b of buildings) {
          const alive = b.s.death_t == null || t < b.s.death_t;
          if (!alive) { const since = t - b.s.death_t!; if (since < 1.8) { const big = b.s.kind === "ancient" ? 2 : 1; burst(b.s.x, b.s.y, 2, b.s.death_t! * 1.7, since, 1.8, 46 * big, 9 * big, rubbleCol, 16); burst(b.s.x, b.s.y, 1, b.s.death_t! * 3.3, since, 1.1, 20, 13 * big, whiteCol, 9); if (fresh && b.s.death_t! > prev) { sfx("kill", 0.4 + 0.6 * near(b.s.x, b.s.y)); shake = Math.max(shake, 0.6 * near(b.s.x, b.s.y)); } } }
          if (b.model) { b.model.visible = alive; for (const o of b.shapes) o.visible = !alive && o !== b.gem; b.grp.scale.y = 0.12; }   // a fallen building leaves its plain rubble
          else { b.gem.visible = alive; b.grp.scale.y = alive ? 1 : 0.3; }
          // a standing tower fires at the nearest enemy in its range (which one it picked is not in the replay)
          if (alive && b.s.kind === "tower") {
            let best = 780 * 780, bx = 0, by = 0, found = false;
            for (let i = 0; i < eng.creepCount; i++) { const c = eng.creeps[i]; if (c.kind > CreepKind.Dire || c.kind === b.s.team - 2 || c.dying) continue; const r = (c.x - b.s.x) ** 2 + (c.y - b.s.y) ** 2; if (r < best) { best = r; bx = c.x; by = c.y; found = true; } }
            for (const E of eng.heroes) { if (!E.alive || E.team === b.s.team) continue; const r = (E.x - b.s.x) ** 2 + (E.y - b.s.y) ** 2; if (r < best && !found) { best = r; bx = E.x; by = E.y; found = true; } }
            if (found && (!vTeam || seenAt(vis, bx, by))) shoot(b.s.x, b.s.y, 3.9, bx, by, 0.6, frac(t * 1.05 + b.s.x * 0.001), 1.5, shotCol[b.s.team === 2 ? 0 : 1]);
          }
        }
        // creeps: the ones this view may show, nearest the camera first (those get the animated models)
        const tx = controls.target.x / S, ty = -controls.target.z / S; order.length = 0;
        for (let i = 0; i < eng.creepCount && i < far.length; i++) {
          const c = eng.creeps[i];
          if (vTeam && c.kind !== vTeam - 2 && c.team !== vTeam && !seenAt(vis, c.x, c.y)) continue;   // the other side's creeps in the dark
          far[i] = (c.x - tx) ** 2 + (c.y - ty) ** 2; order.push(i);
        }
        order.sort(byDist);
        let n = 0, modeled = 0;
        for (const i of order) {
          const c = eng.creeps[i], yaw = c.yaw + Math.PI / 2, rosh = c.kind === CreepKind.Roshan, courier = c.kind === CreepKind.Courier, side = (courier ? c.team === 2 : c.kind === CreepKind.Radiant) ? "radiant" : "dire";
          const um = c.kind === CreepKind.Roshan || courier ? undefined : unitModel[eng.creepNames[c.utype]];
          const key = um ? um[0] : rosh ? "roshan" : courier ? `courier_${side}` : c.kind <= CreepKind.Dire ? `creep_${side}_${c.big ? "siege" : c.ranged && creepSrc[`creep_${side}_ranged`] ? "ranged" : "melee"}` : "";
          const torm = c.kind === CreepKind.Tormentor, a = key && (rosh || courier || torm || modeled < CREEP_MODELS) ? takeCreep(c.id, key, um ? um[1] : 0) : null;
          setAt(here, c.x, c.y);
          if (a) {   // animated model: run while moving, attack while standing its ground, tip over when it dies
            if (c.act === Act.Attack && (c.big || key.endsWith("ranged")) && (c.targetX !== c.x || c.targetY !== c.y)) shoot(c.x, c.y, 0.9, c.targetX, c.targetY, 0.6, frac(t * (c.big ? 0.45 : 1) + c.id * 0.37), c.big ? 1.3 : 0.7, shotCol[c.kind === CreepKind.Radiant ? 0 : 1]);
            modeled++; stamp[c.id] = frameNo; a.root.position.copy(here);
            const dieClip = c.dying ? a.actions.die : undefined;
            // with a death animation the creep crumples on its own and only sinks at the end; without one it tips over
            a.root.rotation.set(c.dying && !dieClip ? -c.dying * 1.4 : 0, yaw, 0); if (c.dying) a.root.position.y -= (dieClip ? Math.max(0, c.dying - 0.6) * 1.2 : c.dying * 0.5);
            play(a, c.act === Act.Dead ? (dieClip ? "die" : "idle") : ACT_NAME[c.act]);
            if (dieClip) { dieClip.time = Math.min(dieClip.getClip().duration - 0.02, c.dying * 1.4); a.mixer?.update(0); }
            else if (a.mixer && !c.dying) { if (a.actions.run && a.pace > 0) a.actions.run.timeScale = c.act === Act.Run ? clamp((c.speed * S) / a.pace, 0.3, 2) : 1; a.mixer.update(dt); }
            if (!c.dying) {
              const k = rosh ? 2.4 : c.big ? 1.1 : 0.62, hp = clamp(c.hp, 0.02, 1);
              if (sn < SHADOWS) shadows.setMatrixAt(sn++, m4.compose(v3.set(here.x, here.y + 0.05, here.z), q, sc.set(k, 1, k)));
              if (bn < CREEP_MODELS + 4) { bars.setMatrixAt(bn, m4.compose(v3.set(here.x, here.y + (rosh ? 5.2 : 2.25), here.z), camera.quaternion, sc.set((rosh ? 2.6 : 0.95) * hp, rosh ? 1.6 : 1, 1))); bars.setColorAt(bn, barCol[Math.min(2, c.kind)]); bn++; }
            }
            continue;
          }
          if (n >= CREEP_MAX) continue;
          // simple shape with its own motion: a hop while walking, a lunge while fighting, a fall when it dies
          const k = courier ? 0.8 : c.kind >= CreepKind.Roshan ? 3.4 : c.big ? 1.5 : 1, ph = t * 9 + c.id;
          yQ.setFromAxisAngle(UP, yaw); tiltQ.setFromAxisAngle(SIDE, c.dying ? c.dying * 1.5 : c.act === Act.Run ? 0.18 : c.act === Act.Attack ? 0.12 + Math.max(0, Math.sin(ph * 0.8)) * 0.5 : 0); yQ.multiply(tiltQ);
          if (c.act === Act.Run) here.y += Math.abs(Math.sin(ph)) * 0.14; if (c.dying) here.y -= c.dying * 0.35;
          creeps.setMatrixAt(n, m4.compose(here, yQ, v3.set(k, k, k))); creeps.setColorAt(n, courier ? creepCol[c.team === 2 ? 0 : 1] : creepCol[Math.min(4, c.kind)]); n++;
        }
        for (const [id, a] of creepOwner) if (stamp[id] !== frameNo) { a.root.visible = false; creepOwner.delete(id); }
        creeps.count = n; creeps.instanceMatrix.needsUpdate = true; if (creeps.instanceColor) creeps.instanceColor.needsUpdate = true;
        // wards
        let wn = 0;
        for (const w of d.wards) { if (wn >= WARD_MAX || t < w.t0 || (w.t1 != null && t >= w.t1) || (vTeam && w.team !== vTeam)) continue; wards.setMatrixAt(wn, m4.compose(setAt(here, w.x, w.y), q, one)); wards.setColorAt(wn, w.type === "obs" ? obsCol : senCol); wn++; }
        wards.count = wn; wards.instanceMatrix.needsUpdate = true; if (wards.instanceColor) wards.instanceColor.needsUpdate = true;
        // heroes
        selRing.visible = false; let fn2 = 0, dn2 = 0; const frameIdx = idxAt(d.frames.t, t);
        for (let hi = 0; hi < heroes.length; hi++) {
          const H = heroes[hi], E = eng.heroes[hi]; setAt(p3, E.x, E.y);
          H.grp.position.copy(p3); H.grp.rotation.y = E.yaw + Math.PI / 2;
          const A = H.actor;
          if (A) {
            // each ability has its own cast animation where the model carries one
            const slotN = E.act === Act.Cast ? castSlot[E.cast] : 0, drift = E.act === Act.Idle && E.speed > 40;
            let want = drift ? "run" : slotN && A.actions[`cast${slotN}`] ? `cast${slotN}` : ACT_NAME[E.act];
            if (want.startsWith("cast")) { const ca = A.actions[want] || A.actions.idle; if (A.cur === want && ca && !ca.isRunning()) H.castDone = frameIdx; if (H.castDone === frameIdx) want = "idle"; }
            play(A, want);
            // the run cycle is paced to the hero's real speed, so feet do not slide over the ground
            if (A.actions.run && A.pace > 0) A.actions.run.timeScale = E.act === Act.Run || drift ? clamp((E.speed * S) / A.pace, 0.25, 2) : 1;
            // the fall is placed by how long ago the hero died, so a paused or scrubbed replay shows the body down, not standing
            if (E.act === Act.Dead && A.actions.die) { A.actions.die.time = Math.min(A.actions.die.getClip().duration - 0.02, E.deadFor); A.mixer?.update(0); }
            else if (A.mixer) A.mixer.update(dt);
            // parts that fly off the skeleton are hidden; looked for a moment into every clip the first time it plays
            if (A.cur !== H.clip) { H.clip = A.cur; H.frames = H.seen.has(A.cur) ? -1 : 0; }
            if (H.frames >= 0 && ++H.frames === 14) { H.seen.add(A.cur); H.frames = -1; H.grp.updateMatrixWorld(true); hideStrays(A.root, p3.x, p3.z); }
          }
          const how = E.hidden, enemy = !!vTeam && E.team !== vTeam, hidden = enemy && (!seenAt(vis, E.x, E.y) || (!!how && !revealed(d, E.slot, t, E.x, E.y, how)));
          // a hero attacking from range sends its shot across; up close the swing is the animation itself
          if (E.alive && E.act === Act.Attack && !hidden && Math.hypot(E.targetX - E.x, E.targetY - E.y) > 260) shoot(E.x, E.y, 1.5, E.targetX, E.targetY, 0.7, frac(t * 1.2 + E.slot * 0.31), 1.05, shotCol[E.team === 2 ? 0 : 1]);
          if (E.alive && E.act === Act.Attack && !hidden) {   // each swing lands with a few sparks on the target
            const off = E.slot * 0.31, hitT = (Math.floor(t * 1.2 + off) - off) / 1.2;
            burst(E.targetX, E.targetY, 0.9, hitT * 7.3 + E.slot, t - hitT, 0.3, 5, 5.5, whiteCol, 5);
            if (fresh && hitT > prev) sfx("hit", near(E.targetX, E.targetY) * 0.8);
          }
          {   // a heavy blow: the health lost in this second floats off the hero
            const fi = frameIdx, s2 = d.frames.heroes[E.slot], drop = fi + 1 < d.frames.t.length && s2.alive[fi] ? s2.hp[fi] - s2.hp[fi + 1] : 0;
            if (drop > Math.max(90, s2.max_hp[fi] * 0.08) && !hidden && dn2 < dmgs.length) {
              const age = t - d.frames.t[fi]; setAt(v3, E.x, E.y, 3.4 + age * 1.6); v3.project(camera);
              if (v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05) { const g2 = dmgs[dn2++], text = `-${drop}`; if (g2.text !== text) { g2.text = text; g2.e.textContent = text; }
                g2.e.style.display = ""; g2.e.style.opacity = String(Math.max(0, 1 - age * 0.9)); g2.e.style.transform = `translate(${((v3.x + 1) / 2) * rect.width + 46}px, ${((1 - v3.y) / 2) * rect.height - 14}px) translate(-50%, -100%) scale(${Math.min(1.5, 0.9 + drop / 900)})`; }
            }
          }
          if (E.alive && sn < SHADOWS) shadows.setMatrixAt(sn++, m4.compose(v3.set(p3.x, p3.y + 0.06, p3.z), q, one));
          if (sel === E.slot && (E.alive || E.deadFor < 6)) { selRing.visible = true; selRing.position.set(p3.x, p3.y + 0.08, p3.z); }
          H.veil.visible = !!how && E.alive; H.grp.scale.setScalar(E.alive || A ? 1 : 0.6);
          if (A) {   // an enemy the chosen side cannot see leaves only its faint marker; a body sinks into the ground and is gone, as in the game
            const gone = E.deadFor > 6; A.root.visible = !(enemy && hidden) && !gone; A.root.position.y = E.deadFor > 3 ? -(E.deadFor - 3) * 0.55 : 0; H.ring.visible = E.alive;
          }
          // a blink or teleport: a quick flash where the hero lands
          if (E.jumped && E.alive && fn2 < flashes.length) { const f = flashes[fn2++], ph = (t * 2) % 1; f.visible = true; f.position.set(p3.x, p3.y + 0.1, p3.z); f.scale.setScalar(0.8 + ph * 1.6); (f.material as T.MeshBasicMaterial).opacity = 0.8 * (1 - ph); }
          const dist = camera.position.distanceTo(p3), size = A ? clamp(2400 / dist, 30, 64) : clamp(1500 / dist, 22, 46);
          v3.copy(p3); v3.y += (A ? 3.3 * 0.8 : TOKEN_H) + 0.5; v3.project(camera);
          const on = v3.z < 1 && v3.x > -1.1 && v3.x < 1.1 && v3.y > -1.1 && v3.y < 1.1;
          H.tag.style.display = on ? "" : "none";
          if (on) {
            H.tag.style.transform = `translate(${((v3.x + 1) / 2) * rect.width}px, ${((1 - v3.y) / 2) * rect.height}px) translate(-50%, -100%)`;
            H.tag.style.width = `${size}px`; H.tag.style.opacity = !E.alive ? "0.3" : hidden ? "0.38" : how ? "0.75" : "1"; H.tag.style.zIndex = String(Math.round(2000 - dist * 4));
            H.tag.classList.toggle("sel", sel === E.slot); H.tag.classList.toggle("hid", hidden); H.bar.style.width = `${E.maxHp > 0 && E.alive ? (100 * E.hp) / E.maxHp : 0}%`;
            H.mana.style.width = `${E.maxMana > 0 && E.alive ? (100 * E.mana) / E.maxMana : 0}%`; if (E.level !== H.lvNow) { H.lvNow = E.level; H.lv.textContent = String(E.level || ""); }
          }
        }
        for (; fn2 < flashes.length; fn2++) flashes[fn2].visible = false; for (; dn2 < dmgs.length; dn2++) dmgs[dn2].e.style.display = "none";
        // spells cast in the last moments: the shot travelling to where it was aimed, then a ring and a pillar of light there
        let rn = 0, un = 0, cn = 0; const FLY = 0.32, LAST = 1.5;
        for (let i = idxCast(casts, t - LAST); i < casts.length && casts[i].t <= t; i++) {
          const e = casts[i], age = t - e.t, C0 = eng.heroes[e.hero]; if (!C0) continue;
          if (vTeam && C0.team !== vTeam && !seenAt(vis, C0.x, C0.y)) continue;
          const c = heroAt(d, e.hero, e.t), cx = e.x || e.y ? e.x! : e.target >= 0 ? heroAt(d, e.target, e.t).x : c.x, cy = e.x || e.y ? e.y! : e.target >= 0 ? heroAt(d, e.target, e.t).y : c.y;
          const aimed = Math.hypot(cx - c.x, cy - c.y) > 150, col = colorOf(e.name || "", C0.team), hit = aimed ? age - FLY : age;
          if (aimed && age < FLY) shoot(c.x, c.y, 1.6, cx, cy, 0.5, age / FLY, 2.1, col);
          burst(cx, cy, 0.6, e.t * 3.1 + e.hero, hit, 0.75, 18, 7, col, 9);
          if (fresh && e.t > prev) sfx("cast", near(c.x, c.y));
          if (hit >= 0) {
            const u = hit / (LAST - (aimed ? FLY : 0));
            if (rn < rings.length) { const r = rings[rn++], k = 1.1 + u * 2.6; r.visible = true; setAt(r.position, cx, cy, 0.12); r.scale.set(k, k, k); (r.material as T.MeshBasicMaterial).color.copy(col); (r.material as T.MeshBasicMaterial).opacity = 0.9 * (1 - u); }
            if (un < bursts.length && u < 0.55) { const b = bursts[un++], v = u / 0.55; b.visible = true; setAt(b.position, cx, cy, 0); b.scale.set(0.7 + v * 0.9, 0.5 + v * 1.1, 0.7 + v * 0.9); (b.material as T.MeshBasicMaterial).color.copy(col); (b.material as T.MeshBasicMaterial).opacity = 0.55 * (1 - v); }
          }
          // the spell's icon over the caster, as the game shows a cast to spectators
          if (age < 1.25 && e.name && cn < castTags.length) {
            setAt(v3, C0.x, C0.y, heroes[e.hero].actor ? 5.6 : TOKEN_H + 2.2); v3.project(camera);
            if (v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05) {
              const g2 = castTags[cn++]; if (g2.name !== e.name) { g2.name = e.name; g2.e.style.visibility = "hidden"; g2.img.src = abilityIcon(e.name); }
              g2.e.style.display = ""; g2.e.style.opacity = String(age < 0.9 ? 1 : 1 - (age - 0.9) / 0.35);
              g2.e.style.transform = `translate(${((v3.x + 1) / 2) * rect.width}px, ${((1 - v3.y) / 2) * rect.height - age * 10}px) translate(-50%, -100%) scale(${age < 0.12 ? 0.6 + age * 3.3 : 1})`;
            }
          }
        }
        // signature spells at their real size and length
        let tn = 0; const ringAt = (x: number, y: number, k: number, c: T.Color, op: number) => { if (tn >= thin.length || op <= 0.01) return; const r = thin[tn++]; r.visible = true; setAt(r.position, x, y, 0.14); r.scale.set(k, k, k); (r.material as T.MeshBasicMaterial).color.copy(c); (r.material as T.MeshBasicMaterial).opacity = op * Math.min(1, 0.25 + 1.6 / Math.max(1, k)); };   // a large ring is added light over a lot of ground: keep it from whiting the screen out
        const pillarAt = (x: number, y: number, w: number, h: number, c: T.Color, op: number) => { if (un >= bursts.length || op <= 0.01) return; const b = bursts[un++]; b.visible = true; setAt(b.position, x, y, 0); b.scale.set(w, h, w); (b.material as T.MeshBasicMaterial).color.copy(c); (b.material as T.MeshBasicMaterial).opacity = op; };
        let dn3 = 0;
        for (let i = idxCast(sigs, t - 6.5); i < sigs.length && sigs[i].t <= t; i++) {
          const e = sigs[i], [shape, rad, life, hex, shk] = SIGNATURE[e.name!], age = t - e.t, C0 = eng.heroes[e.hero]; if (age >= life || !C0) continue;
          if (vTeam && C0.team !== vTeam && !seenAt(vis, C0.x, C0.y)) continue;
          const c = heroAt(d, e.hero, e.t), cx = e.x || e.y ? e.x! : e.target >= 0 ? heroAt(d, e.target, e.t).x : c.x, cy = e.x || e.y ? e.y! : e.target >= 0 ? heroAt(d, e.target, e.t).y : c.y;
          let col = sigCol.get(hex); if (!col) sigCol.set(hex, (col = new THREE.Color(hex)));
          const u = age / life, R = rad * S, seed = e.t * 2.3 + e.hero, fade = Math.min(1, age / 0.18) * Math.min(1, (life - age) / 0.45);
          if (fresh && e.t > prev) { sfx("ult", 0.3 + 0.7 * near(cx, cy)); shake = Math.max(shake, shk * 0.8 * near(cx, cy)); }
          if (shape === "dome") {
            if (dn3 < domes.length) { const m = domes[dn3++]; m.visible = true; setAt(m.position, cx, cy, 0); const g = Math.min(1, age / 0.22); m.scale.set(R * g, R * g * 0.8, R * g); m.rotation.y = t * 0.5; const mu = (m.material as T.ShaderMaterial).uniforms; mu.col.value.copy(col); mu.op.value = (0.85 + 0.15 * Math.sin(t * 5)) * fade; mu.time.value = t; }
            ringAt(cx, cy, R, col, 0.9 * fade); ringAt(cx, cy, R * (0.25 + 0.75 * frac(t * 0.7)), col, 0.35 * fade * (1 - frac(t * 0.7)));
            burst(cx, cy, 0.4, seed, age, 0.6, 26, R * 1.6, col, 7);
          } else if (shape === "quake") {
            const w = Math.min(1, u / 0.6); ringAt(cx, cy, 0.4 + R * w, col, 0.95 * (1 - u)); ringAt(cx, cy, 0.4 + R * Math.max(0, w - 0.18), col, 0.6 * (1 - u)); ringAt(cx, cy, 0.4 + R * Math.max(0, w - 0.36), col, 0.35 * (1 - u));
            burst(cx, cy, 0.5, seed, age, life, 54, (R / life) * 1.5, col, 13); pillarAt(cx, cy, 1 + R * 0.12, 1.2 * (1 - u), col, 0.5 * (1 - u) * (1 - u));
          } else if (shape === "nova") {
            for (let k = 0; k < 3; k++) { const p = frac(age / 1.1 + k / 3); ringAt(cx, cy, 0.4 + R * p, col, 0.7 * (1 - p) * fade); }
            const beat = Math.floor(age / 0.28);   // something lands inside the area every beat
            for (let k = 0; k < 3; k++) { const a = rnd(seed + beat * 3.7 + k) * 6.283, r0 = Math.sqrt(rnd(seed + beat * 1.3 + k * 7)) * rad * 0.9, bx = cx + Math.cos(a) * r0, by = cy + Math.sin(a) * r0, ba = age - beat * 0.28; burst(bx, by, 0.4, seed + beat + k, ba, 0.5, 9, 5, col, 8); pillarAt(bx, by, 0.5, 1.5, col, 0.5 * (1 - ba / 0.28)); }
          } else {
            const hitAt = (x: number, y: number, sd: number) => { pillarAt(x, y, 0.55 + R * 0.3 * (1 - u), 3.2, col, 0.85 * (1 - u)); pillarAt(x, y, 0.25, 4.2, col, 1 - u); ringAt(x, y, 0.6 + R * 1.3 * u, col, 0.9 * (1 - u)); burst(x, y, 0.8, sd, age, Math.min(life, 0.9), 30, 8, col, 12); };
            if (shape === "all") { for (const H of eng.heroes) if (H.team !== C0.team && (H.alive || H.deadFor < life)) hitAt(H.x, H.y, seed + H.slot); } else hitAt(cx, cy, seed);
          }
        }
        for (; dn3 < domes.length; dn3++) domes[dn3].visible = false;
        // level-ups: a golden column and rising sparks, as in the game
        for (const H of eng.heroes) {
          if (H.level > levelWas[H.slot] && levelWas[H.slot] > 0 && fresh && H.alive) { levelAt[H.slot] = t; if (!vTeam || H.team === vTeam || seenAt(vis, H.x, H.y)) sfx("level", 0.6 * near(H.x, H.y)); }
          levelWas[H.slot] = H.level; const la = t - levelAt[H.slot];
          if (la >= 0 && la < 1.1 && H.alive && !(vTeam && H.team !== vTeam && !seenAt(vis, H.x, H.y))) { const v = la / 1.1; pillarAt(H.x, H.y, 0.55, 1.1 + v * 0.9, lvlCol, 0.75 * (1 - v)); ringAt(H.x, H.y, 0.7 + v * 1.6, lvlCol, 0.8 * (1 - v)); burst(H.x, H.y, 0.3, levelAt[H.slot] + H.slot, la, 1.1, 16, 2.2, lvlCol, 9); }
        }
        // fireflies and embers around the camera
        { const cxm = controls.target.x, czm = controls.target.z, SPAN = 46;
          for (let k = 0; k < MOTES; k++) {
            const bx = rnd(k * 1.37) * SPAN, bz = rnd(k * 2.91 + 5) * SPAN, wob = t * (0.25 + rnd(k) * 0.3) + k;
            const x = cxm + ((((bx - cxm) % SPAN) + SPAN) % SPAN) - SPAN / 2 + Math.sin(wob) * 0.9, z = czm + ((((bz - czm) % SPAN) + SPAN) % SPAN) - SPAN / 2 + Math.cos(wob * 0.8) * 0.9;
            const wx = x / S, wy = -z / S, dire = wx + wy > 0, rise = dire ? frac(t * 0.12 + rnd(k * 3.3)) : 0.5 + 0.5 * Math.sin(wob * 0.6), tw = 0.35 + 0.65 * Math.abs(Math.sin(wob * 1.7)), dim = (dire ? 1 - rise : 1) * tw * (0.45 + 0.55 * nightAmt);
            mPos[k * 3] = x; mPos[k * 3 + 1] = groundY(wx, wy) + 0.5 + rise * (dire ? 3.2 : 1.4); mPos[k * 3 + 2] = z;
            mCol[k * 3] = (dire ? 1 : 0.7) * dim; mCol[k * 3 + 1] = (dire ? 0.38 : 1) * dim; mCol[k * 3 + 2] = (dire ? 0.12 : 0.45) * dim;
          }
          mGeo.attributes.position.needsUpdate = true; mGeo.attributes.color.needsUpdate = true; }
        for (; tn < thin.length; tn++) thin[tn].visible = false;
        for (; rn < rings.length; rn++) rings[rn].visible = false; for (; un < bursts.length; un++) bursts[un].visible = false; for (; cn < castTags.length; cn++) castTags[cn].e.style.display = "none";
        // last hits and denies: the gold floats up from the creep as it falls
        let pn = 0; const LH = eng.lastHits;
        for (let i = idxCast(LH, t - 1.3); i < LH.length && LH[i].t <= t && pn < pops.length; i++) {
          const L = LH[i], age = t - L.t;
          if (!L.deny) burst(L.x, L.y, 0.8, L.t * 5.7 + L.slot, age, 0.7, 7, 3.2, goldCol, 11);
          if (fresh && L.t > prev) sfx(L.deny ? "deny" : "coin", near(L.x, L.y) * (sel == null || sel === L.slot ? 1 : 0.45));
          if (!L.deny && !L.gold) continue;
          if (vTeam && eng.heroes[L.slot].team !== vTeam) continue;   // only your own side's gold is shown, as in the game
          setAt(v3, L.x, L.y, 1.6 + age * 1.3); v3.project(camera); if (v3.z >= 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05) continue;
          const g2 = pops[pn++], text = L.deny ? "!" : `+${L.gold}`; if (g2.text !== text) { g2.text = text; g2.e.textContent = text; g2.e.classList.toggle("deny", L.deny); }
          g2.e.style.display = ""; g2.e.style.opacity = String(age < 0.8 ? 1 : Math.max(0, 1 - (age - 0.8) / 0.5)); g2.e.style.transform = `translate(${((v3.x + 1) / 2) * rect.width}px, ${((1 - v3.y) / 2) * rect.height}px) translate(-50%, -100%)`;
        }
        for (; pn < pops.length; pn++) pops[pn].e.style.display = "none";
        shots.count = shn; shots.instanceMatrix.needsUpdate = true; if (shots.instanceColor) shots.instanceColor.needsUpdate = true;
        // kills: a big burst where the hero fell, a thump, and a small shake of the camera
        for (let i = idxCast(killList, t - 1.2); i < killList.length && killList[i].t <= t; i++) {
          const k = killList[i], age = t - k.t, v = d.frames.heroes[k.target], kx = k.x || v.x[frameIdx], ky = k.y || v.y[frameIdx];
          if (vTeam && !seenAt(vis, kx, ky)) continue;
          burst(kx, ky, 1.2, k.t * 1.3, age, 1.2, 34, 9, bloodCol, 13); burst(kx, ky, 1.2, k.t * 2.9, age, 0.8, 16, 12, whiteCol, 8);
          if (fresh && k.t > prev) { sfx("kill", 0.35 + 0.65 * near(kx, ky)); shake = Math.max(shake, 0.5 * near(kx, ky)); }
        }
        for (let i = pn2 * 3; i < lastP * 3; i++) pPos[i] = 0; lastP = pn2;
        pGeo.setDrawRange(0, pn2); pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true;
        // camera: on the selected hero, or wherever the director says the action is; free once the map is dragged
        {
          // lock with nobody picked takes the hero the director is watching; unpicking the hero ends the lock
          if (lockRef.current && sel == null) { if (!lockAsked.current) { let s = dir.subject[frameIdx]; if (s < 0) { let best = 1e9; for (const H of eng.heroes) { const dd = Math.hypot(H.x * S - controls.target.x, -H.y * S - controls.target.z) + (H.alive ? 0 : 1e4); if (dd < best) { best = dd; s = H.slot; } } }   // the director is on a building or Roshan: take the living hero nearest the camera
            if (s >= 0) { lockAsked.current = now; P.onSelect(s); } } else if (now - lockAsked.current > 600) setLock(false); dirty = 2; }
          else if (lockRef.current) lockAsked.current = lockAsked.current || 1; else lockAsked.current = 0;
          const locked = lockRef.current && sel != null && !!eng.heroes[sel];
          const follow = sel != null && eng.heroes[sel] && (locked || autoRef.current || P.getFollow()); let stiff = 10, on = false;
          if (locked && !eng.heroes[sel!].alive && eng.heroes[sel!].deadFor > 3) { setAt(here, dir.x[frameIdx], dir.y[frameIdx]); stiff = 2.4; on = true; }   // dead: watch the game until the respawn
          else if (follow) { const E = eng.heroes[sel!]; setAt(here, E.x, E.y); on = true; }
          else if (autoRef.current) { setAt(here, dir.x[frameIdx], dir.y[frameIdx]); stiff = 2.4; on = true; }
          if (on) { const dx = here.x - controls.target.x, dz = here.z - controls.target.z; const far2 = Math.hypot(dx, dz), k = far2 > (follow ? 30 : 24) ? 1 : 1 - Math.exp(-real * stiff);   // keeps up at any frame rate, and cuts straight there when it is far
            controls.target.x += dx * k; controls.target.z += dz * k; camera.position.x += dx * k; camera.position.z += dz * k; if (far2 > 0.01) dirty = 2; }
          { const mode = (autoRef.current ? 1 : 0) + (lockRef.current ? 2 : 0); if (mode !== wasAuto) { if (mode > wasAuto) autoZoom = true; wasAuto = mode; dirty = 2; } }
          // back out as far as the living heroes around the action are spread; scroll or pinch to take the zoom over
          if (on && autoZoom) { let r = 0; for (const E of eng.heroes) { if (!E.alive) continue; const dd = Math.hypot(E.x * S - controls.target.x, -E.y * S - controls.target.z); if (dd < 16 && dd > r) r = dd; }
            const want = clamp(baseD + r * 1.2, baseD, baseD * 1.9); zOff.copy(camera.position).sub(controls.target); const cur = zOff.length(), nd = cur + (want - cur) * (1 - Math.exp(-real * 1.2));
            if (Math.abs(nd - cur) > 0.005) { zOff.multiplyScalar(nd / cur); camera.position.copy(controls.target).add(zOff); dirty = 2; } }
          camRef.current.x = controls.target.x / S; camRef.current.y = -controls.target.z / S;
          if (relief) reliefNear(camRef.current.x, camRef.current.y, now);
          if (win && backdrop && mapImage) placeWin((camRef.current.x - backdrop.x0) / backdrop.w, (camRef.current.y - backdrop.y0) / backdrop.h);
          if (camRef.current.go) { const [gx, gy] = camRef.current.go; camRef.current.go = null; setAt(here, gx, gy); const dx = here.x - controls.target.x, dz = here.z - controls.target.z; controls.target.x += dx; controls.target.z += dz; camera.position.x += dx; camera.position.z += dz; dirty = 2; }
        }
        if (shake > 0.01) { shakeOff.set((rnd(now) - 0.5) * shake, (rnd(now + 1) - 0.5) * shake * 0.6, (rnd(now + 2) - 0.5) * shake); shake *= Math.exp(-real * 9); dirty = 2; } else shakeOff.set(0, 0, 0);
        shadows.count = sn; shadows.instanceMatrix.needsUpdate = true; bars.count = bn; bars.instanceMatrix.needsUpdate = true; if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
        // the sun and its shadow box follow the camera; the box grows as the camera pulls back
        if (sun.castShadow) { sun.target.position.copy(controls.target); sun.position.copy(controls.target).addScaledVector(SUN_DIR, 80);
          const half = clamp(camera.position.distanceTo(controls.target) * 0.8, 14, 60), scam = sun.shadow.camera;
          if (scam.right !== half) { scam.left = -half; scam.right = half; scam.top = half; scam.bottom = -half; scam.updateProjectionMatrix(); } }
        camera.position.add(shakeOff); if (composer) composer.render(); else renderer.render(scene, camera); camera.position.sub(shakeOff);
        // frames drawn back to back that take over ~30 ms: give up the glow first, then the real shadows
        if (!forced && (composer || hq || (dprCap > 1.25 && (window.devicePixelRatio || 1) > 1.25))) { if (now - lastDrawn < 100) { slowSum += now - lastDrawn; slowN++; if (slowN >= 90) { if (slowSum / slowN > 30) stepDown(); slowSum = 0; slowN = 0; } } lastDrawn = now; }
      };
      frame();
      undo.push(() => ro.disconnect());
    })();
    return () => { dead = true; cancelAnimationFrame(raf); cleanup(); };
    // the scene is built once per match; everything that changes is read through props.current each frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.d.meta.match_id, p.world]);

  return (
    <div className="view3d" ref={host} onPointerDown={sfxStart}>
      <div className="tags3d" ref={tags} />
      <Hud3D d={p.d} getT={p.getT} sel={p.sel} onSelect={p.onSelect} playing={p.playing} onToggle={() => { sfxStart(); p.onToggle(); }} onSeek={p.onSeek} speed={p.speed} onSpeed={p.onSpeed} speeds={p.speeds}
        backdrop={p.backdrop} getCam={() => camRef.current} onCam={(x, y) => { setAuto(false); setLock(false); camRef.current.go = [x, y]; }}
        auto={auto} onAuto={() => { setAuto((a) => !a); setLock(false); }} lock={lock} onLock={() => setLock((l) => !l)} sound={sound} onSound={() => setSound((s) => { try { localStorage.setItem("dota-edge-3d-sound", s ? "off" : "on"); } catch {} return !s; })} full={full} onFull={() => setFull((f) => !f)} />
    </div>
  );
}

// first cast at or after time t (casts are in time order)
function idxCast(casts: { t: number }[], t: number): number {
  let lo = 0, hi = casts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (casts[mid].t < t) lo = mid + 1; else hi = mid; }
  return lo;
}

