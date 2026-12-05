"use client";
// The captain's mode draft of one simulated game, step by step: who banned and picked what, in the 7.42 order.
// The game stores the 24 heroes in draft order; which team took each step follows from the order and who had first pick.
import { heroIcon } from "@/lib/dota";

// [first-pick team?, pick?] for each of the 24 steps (same table as ORDER in pipeline/sim_league.py)
export const CM: [boolean, boolean][] = [[true, false], [true, false], [false, false], [false, false], [true, false], [false, false], [false, false], [true, true], [false, true],
  [true, false], [true, false], [false, false], [false, true], [true, true], [true, true], [false, true], [false, true], [true, true],
  [true, false], [false, false], [true, false], [false, false], [true, true], [false, true]];
const PHASES: [string, number, number][] = [["Ban phase 1", 0, 7], ["Pick phase 1", 7, 9], ["Ban phase 2", 9, 12], ["Pick phase 2", 12, 18], ["Ban phase 3", 18, 22], ["Pick phase 3", 22, 24]];

type Side = { name: string; tag: string };
// seq: 24 hero indices in draft order; radiantFirst: radiant had first pick
export function draftSteps(seq: number[], radiantFirst: boolean) {
  return seq.map((h, k) => { const [first, pick] = CM[k]; return { k, h, pick, radiant: first === radiantFirst }; });
}

export default function SimDraft({ seq, radiantFirst, radiant, dire, heroes, names }: { seq: number[]; radiantFirst: boolean; radiant: Side; dire: Side; heroes: string[]; names: Record<string, string> }) {
  if (!seq || seq.length !== 24) return null;
  const steps = draftSteps(seq, radiantFirst), nm = (h: number) => names[heroes[h]] ?? heroes[h];
  const Icon = ({ h, ban }: { h: number; ban: boolean }) => (
    <span style={{ position: "relative", display: "inline-block", width: 28, height: 28, flex: "none" }}>
      <img src={heroIcon(heroes[h])} alt={nm(h)} width={28} height={28} loading="lazy" style={{ filter: ban ? "grayscale(1) brightness(.6)" : undefined, borderRadius: 3 }} />
      {ban && <svg viewBox="0 0 28 28" width={28} height={28} style={{ position: "absolute", inset: 0 }}><line x1="3" y1="25" x2="25" y2="3" stroke="#e5484d" strokeWidth="2.5" /></svg>}
    </span>);
  const team = (r: boolean) => (r ? radiant : dire);
  return (
    <div className="simdraft" style={{ marginTop: 10 }}>
      <style>{".simdraft .ph{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:4px;margin:2px 0 8px}.simdraft .st{display:flex;align-items:center;gap:6px;padding:3px 6px;border:1px solid var(--line);border-radius:6px;font-size:12px;min-width:0}.simdraft .st span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"}</style>
      <div className="mut small" style={{ marginBottom: 6 }}>Captain&apos;s mode · <b className={radiantFirst ? "rad" : "dire"}>{team(radiantFirst).name}</b> had first pick</div>
      {PHASES.map(([label, a, b]) => (
        <div key={label}>
          <div className="mut small" style={{ textTransform: "uppercase", letterSpacing: ".08em", fontSize: 10 }}>{label}</div>
          <div className="ph">{steps.slice(a, b).map((s) => (
            <div key={s.k} className="st" style={{ borderLeft: `3px solid ${s.radiant ? "var(--rad, #4caf50)" : "var(--dire, #e5484d)"}`, opacity: s.pick ? 1 : 0.85 }} title={`${s.k + 1}. ${team(s.radiant).name} ${s.pick ? "pick" : "ban"}: ${nm(s.h)}`}>
              <span className="mut" style={{ width: 16, textAlign: "right", flex: "none" }}>{s.k + 1}</span>
              <Icon h={s.h} ban={!s.pick} />
              <span className="n" style={{ lineHeight: 1.25 }}><span style={{ fontSize: 10 }}><span className={s.radiant ? "rad" : "dire"} style={{ fontWeight: 700 }}>{team(s.radiant).tag}</span> <span className="mut">{s.pick ? "pick" : "ban"}</span></span><br /><span style={{ fontWeight: s.pick ? 700 : 400, textDecoration: s.pick ? undefined : "line-through" }}>{nm(s.h)}</span></span>
            </div>))}</div>
        </div>))}
      <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", alignItems: "center", fontSize: 12 }}>
        {[true, false].map((r) => [
          <span key={"l" + r} className={r ? "rad" : "dire"}>{team(r).tag} banned</span>,
          <span key={"b" + r} style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>{steps.filter((s) => !s.pick && s.radiant === r).map((s) => <Icon key={s.k} h={s.h} ban />)}</span>])}
      </div>
    </div>
  );
}
