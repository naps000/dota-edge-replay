// probe: step-1 investigation of what a replay records per tick for heroes and creeps (dev tool, not used by the ingest).
//
// It prints, from one real replay:
//   - every entity property that changes on one hero, its abilities, a lane creep and a neutral inside two short windows
//     (laning and a teamfight), with how many ticks pass between changes (30 ticks = 1 s);
//   - the combat-log types over the whole match, with sample rows inside the windows;
//   - every user/net message type over the whole match (counted through reflection, so nothing is guessed), with sample
//     rows for the ones that carry attacks, projectiles and animations;
//   - two feasibility numbers for step 2: creep deaths in the combat log matched to the exact creep entity by tick and
//     unit name, and hero auto-attack damage matched to an attack animation / projectile from that hero.
//
// Usage: probe -in replay.dem -hero npc_dota_hero_dragon_knight -lane 180 -fight 1443 -win 10 > probe.txt
// Player names, Steam ids and account ids are never printed (those fields are skipped).
package main

import (
	"flag"
	"fmt"
	"log"
	"math"
	"os"
	"reflect"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

const tps = 30

type fieldStat struct {
	changes  int
	lastTick uint32
	gaps     []int
	samples  []string
}

type tracked struct {
	label   string
	idx     int32
	prev    map[string]string
	fields  map[string]*fieldStat
	updates int
	first   uint32
	last    uint32
}

// keys that identify a person; never printed
func private(k string) bool {
	l := strings.ToLower(k)
	return strings.Contains(l, "steam") || strings.Contains(l, "accountid") || strings.Contains(l, "playername") || strings.Contains(l, "m_iszplayername")
}

func f64(v interface{}) float64 {
	switch t := v.(type) {
	case int32:
		return float64(t)
	case uint32:
		return float64(t)
	case uint64:
		return float64(t)
	case int64:
		return float64(t)
	case float32:
		return float64(t)
	case bool:
		if t {
			return 1
		}
		return 0
	}
	return math.NaN()
}

func main() {
	in := flag.String("in", "", "replay .dem")
	heroName := flag.String("hero", "npc_dota_hero_dragon_knight", "hero to follow")
	lane := flag.Float64("lane", 180, "laning window start (game seconds)")
	fight := flag.Float64("fight", 1443, "teamfight window start (game seconds)")
	win := flag.Float64("win", 10, "window length (s)")
	flag.Parse()
	f, err := os.Open(*in)
	if err != nil {
		log.Fatal(err)
	}
	p, err := manta.NewStreamParser(f)
	if err != nil {
		log.Fatal(err)
	}

	var (
		gr        *manta.Entity
		gameStart float64
		offsets   []float64
	)
	pausedTicks := func() float64 {
		if gr == nil {
			return 0
		}
		v := f64(gr.Get("m_pGameRules.m_nTotalPausedTicks"))
		if math.IsNaN(v) {
			return 0
		}
		return v
	}
	rawTime := func() float64 { return (float64(p.Tick) - pausedTicks()) / tps }
	off := func() float64 {
		if len(offsets) == 0 {
			return math.NaN()
		}
		s := append([]float64(nil), offsets...)
		sort.Float64s(s)
		return s[len(s)/2]
	}
	gameT := func() float64 { return rawTime() + off() - gameStart }
	winOf := func(t float64) string {
		switch {
		case t >= *lane && t < *lane+*win:
			return "lane"
		case t >= *fight && t < *fight+*win:
			return "fight"
		}
		return ""
	}
	clock := func(t float64) string {
		s := ""
		if t < 0 {
			s, t = "-", -t
		}
		return fmt.Sprintf("%s%d:%06.3f", s, int(t)/60, math.Mod(t, 60))
	}
	clName := func(i uint32) string { s, _ := p.LookupStringByIndex("CombatLogNames", int32(i)); return s }
	unitName := func(e *manta.Entity) string {
		if i := f64(e.Get("m_iUnitNameStringTableIndex")); !math.IsNaN(i) && i >= 0 {
			if s, ok := p.LookupStringByIndex("UnitNames", int32(i)); ok && s != "" {
				return s
			}
		}
		if i := f64(e.Get("m_pEntity.m_nameStringTableIndex")); !math.IsNaN(i) && i >= 0 {
			s, _ := p.LookupStringByIndex("EntityNames", int32(i))
			return s
		}
		return ""
	}
	xy := func(e *manta.Entity) (float64, float64) {
		return f64(e.Get("CBodyComponent.m_cellX"))*128 + f64(e.Get("CBodyComponent.m_vecX")) - 16384,
			f64(e.Get("CBodyComponent.m_cellY"))*128 + f64(e.Get("CBodyComponent.m_vecY")) - 16384
	}
	desc := func(e *manta.Entity) string {
		if e == nil {
			return "<none>"
		}
		return fmt.Sprintf("#%d %s(%s)", e.GetIndex(), unitName(e), e.GetClassName())
	}
	// both readings of a networked 32-bit reference: as an entity index and as a handle (index in the low 14 bits)
	ref := func(v uint32) string {
		if v == 0 || v == 16777215 || v == 0xffffffff {
			return "none"
		}
		if e := p.FindEntityByHandle(uint64(v)); e != nil {
			return "handle→" + desc(e)
		}
		if e := p.FindEntity(int32(v)); e != nil {
			return "index→" + desc(e)
		}
		return fmt.Sprintf("raw %d (unresolved)", v)
	}

	// ---------- message inventory over the whole match (reflection: every callback manta can decode) ----------
	msgCount := map[string]int{}
	cbv := reflect.ValueOf(p.Callbacks)
	for i := 0; i < cbv.NumMethod(); i++ {
		m := cbv.Type().Method(i)
		if !strings.HasPrefix(m.Name, "On") || m.Type.NumIn() != 2 {
			continue
		}
		fnT := m.Type.In(1)
		if fnT.Kind() != reflect.Func {
			continue
		}
		name := strings.TrimPrefix(m.Name, "On")
		fn := reflect.MakeFunc(fnT, func(args []reflect.Value) []reflect.Value {
			msgCount[name]++
			return []reflect.Value{reflect.Zero(fnT.Out(0))}
		})
		cbv.Method(i).Call([]reflect.Value{fn})
	}

	// ---------- tracked entities ----------
	var tr []*tracked
	trByIdx := map[int32]*tracked{}
	curWin := ""
	var heroEnt *manta.Entity
	snap := func(e *manta.Entity) map[string]string {
		m := e.Map()
		o := make(map[string]string, len(m))
		for k, v := range m {
			if private(k) {
				continue
			}
			o[k] = fmt.Sprint(v)
		}
		return o
	}
	track := func(e *manta.Entity, label string) {
		if e == nil {
			return
		}
		if _, ok := trByIdx[e.GetIndex()]; ok {
			return
		}
		t := &tracked{label: label, idx: e.GetIndex(), prev: snap(e), fields: map[string]*fieldStat{}, first: p.Tick}
		tr = append(tr, t)
		trByIdx[e.GetIndex()] = t
	}
	nearest := func(class string, hx, hy float64) *manta.Entity {
		var best *manta.Entity
		bd := math.Inf(1)
		for _, e := range p.FilterEntity(func(e *manta.Entity) bool { return e.GetClassName() == class }) {
			if f64(e.Get("m_lifeState")) != 0 {
				continue
			}
			if _, ok := trByIdx[e.GetIndex()]; ok {
				continue
			}
			x, y := xy(e)
			if d := math.Hypot(x-hx, y-hy); d < bd {
				bd, best = d, e
			}
		}
		return best
	}
	flush := func(w string) {
		fmt.Printf("\n################ ENTITY PROPERTIES THAT CHANGED, window %q ################\n", w)
		for _, t := range tr {
			fmt.Printf("\n=== %s  entity #%d  updates seen: %d over ticks %d..%d\n", t.label, t.idx, t.updates, t.first, t.last)
			ks := make([]string, 0, len(t.fields))
			for k := range t.fields {
				ks = append(ks, k)
			}
			sort.Slice(ks, func(a, b int) bool {
				return t.fields[ks[a]].changes > t.fields[ks[b]].changes || (t.fields[ks[a]].changes == t.fields[ks[b]].changes && ks[a] < ks[b])
			})
			for _, k := range ks {
				s := t.fields[k]
				g := append([]int(nil), s.gaps...)
				sort.Ints(g)
				gs := "-"
				if len(g) > 0 {
					gs = fmt.Sprintf("min %d / median %d / max %d", g[0], g[len(g)/2], g[len(g)-1])
				}
				fmt.Printf("  %-58s changes %4d  ticks between: %-28s  e.g. %s\n", k, s.changes, gs, strings.Join(s.samples, "  "))
			}
		}
		tr, trByIdx = nil, map[int32]*tracked{}
	}

	// ---------- creep deaths (entity side) for the last-hit tie test ----------
	type entDeath struct {
		tick uint32
		idx  int32
		name string
		used bool
	}
	var entDeaths []*entDeath
	alive := map[int32]bool{}
	creepClass := map[string]bool{"CDOTA_BaseNPC_Creep_Lane": true, "CDOTA_BaseNPC_Creep_Neutral": true, "CDOTA_BaseNPC_Creep_Siege": true, "CDOTA_BaseNPC_Creep": true}
	classCount := map[string]int{}

	// hero attack animations / projectiles for the auto-attack tie test (entity index -> ticks)
	heroIdx := map[string]int32{}
	attackAnim := map[int32][]uint32{}
	attackProj := map[int32][]uint32{}
	attackProjTgt := map[int32][]string{}
	projSpeed := map[int32][]int32{}
	activityByHero := map[int32]map[int32]int{}

	phaseOn := map[int32]bool{}
	var phaseStarts []struct {
		tick uint32
		name string
	}
	castStartChanges := 0
	lastCastStart := map[int32]string{}
	dumped := false
	p.OnEntity(func(e *manta.Entity, op manta.EntityOp) error {
		cn := e.GetClassName()
		if strings.HasPrefix(cn, "CDOTA_Ability_") || strings.HasPrefix(cn, "CDOTABaseAbility") {
			if v, ok := e.GetBool("m_bInAbilityPhase"); ok {
				if v && !phaseOn[e.GetIndex()] {
					phaseStarts = append(phaseStarts, struct {
						tick uint32
						name string
					}{p.Tick, unitName(e)})
				}
				phaseOn[e.GetIndex()] = v
			}
			if v := fmt.Sprint(e.Get("m_flCastStartTime")); v != lastCastStart[e.GetIndex()] {
				if _, seen := lastCastStart[e.GetIndex()]; seen {
					castStartChanges++
				}
				lastCastStart[e.GetIndex()] = v
			}
		}
		if !dumped && heroEnt != nil && p.Tick > 20000 {
			dumped = true
			re := []string{"attack", "target", "cast", "phase", "activity", "sequence", "anim", "angle", "ang", "rot", "facing", "life", "moving", "order", "aggro", "speed", "vel"}
			pick := func(ent *manta.Entity, label string) {
				var ks []string
				for k, v := range ent.Map() {
					lk := strings.ToLower(k)
					if private(k) || strings.Contains(lk, "m_hitems") || strings.Contains(lk, "abilities") {
						continue
					}
					for _, r := range re {
						if strings.Contains(lk, r) {
							ks = append(ks, fmt.Sprintf("%s = %v", k, v))
							break
						}
					}
				}
				sort.Strings(ks)
				fmt.Printf("\n== KEYS on %s matching attack|target|cast|phase|activity|sequence|anim|angle|rot|facing|life|moving|order|aggro|speed|vel (%d of %d)\n", label, len(ks), len(ent.Map()))
				for _, k := range ks {
					if len(k) > 120 {
						k = k[:120]
					}
					fmt.Println("  " + k)
				}
			}
			pick(heroEnt, "hero "+*heroName)
			for i := 0; i < 2; i++ {
				if ae := p.FindEntityByHandle(uint64(f64(heroEnt.Get(fmt.Sprintf("m_vecAbilities.%04d", i))))); ae != nil {
					pick(ae, "ability "+unitName(ae))
				}
			}
			for _, c := range p.FilterEntity(func(x *manta.Entity) bool { return x.GetClassName() == "CDOTA_BaseNPC_Creep_Lane" }) {
				pick(c, "lane creep "+unitName(c))
				break
			}
		}
		if op.Flag(manta.EntityOpCreated) {
			classCount[cn]++
		}
		switch {
		case cn == "CDOTAGamerulesProxy":
			gr = e
			if v := f64(e.Get("m_pGameRules.m_flGameStartTime")); v > 0 {
				gameStart = v
			}
		case strings.HasPrefix(cn, "CDOTA_Unit_Hero_"):
			n := unitName(e)
			if n == "" {
				n = cn
			}
			if f64(e.Get("m_hReplicatingOtherHeroModel")) == 16777215 || e.Get("m_hReplicatingOtherHeroModel") == nil {
				if _, ok := heroIdx[n]; !ok {
					heroIdx[n] = e.GetIndex()
				}
			}
			if n == *heroName && heroEnt == nil && f64(e.Get("m_hReplicatingOtherHeroModel")) == 16777215 {
				heroEnt = e
			}
		case creepClass[cn]:
			ls := f64(e.Get("m_lifeState"))
			id := e.GetIndex()
			if op.Flag(manta.EntityOpCreated) {
				alive[id] = ls == 0
			}
			if alive[id] && (ls != 0 || op.Flag(manta.EntityOpDeleted)) {
				alive[id] = false
				entDeaths = append(entDeaths, &entDeath{tick: p.Tick, idx: id, name: unitName(e)})
			}
		}
		if len(offsets) == 0 || gameStart == 0 {
			return nil
		}
		w := winOf(gameT())
		if w != curWin {
			if curWin != "" {
				flush(curWin)
			}
			curWin = w
			if w != "" && heroEnt != nil {
				hx, hy := xy(heroEnt)
				track(heroEnt, "HERO "+*heroName)
				for i := 0; i < 8; i++ {
					for _, key := range []string{"m_vecAbilities.%04d", "m_hAbilities.%04d"} {
						h := f64(heroEnt.Get(fmt.Sprintf(key, i)))
						if math.IsNaN(h) {
							continue
						}
						if ae := p.FindEntityByHandle(uint64(h)); ae != nil && !strings.Contains(unitName(ae), "generic_hidden") {
							track(ae, "ABILITY "+unitName(ae)+" ("+ae.GetClassName()+")")
						}
					}
				}
				track(nearest("CDOTA_BaseNPC_Creep_Lane", hx, hy), "LANE CREEP (nearest to hero at window start)")
				track(nearest("CDOTA_BaseNPC_Creep_Lane", hx, hy), "LANE CREEP 2")
				track(nearest("CDOTA_BaseNPC_Creep_Neutral", hx, hy), "NEUTRAL CREEP (nearest to hero at window start)")
				fmt.Printf("\n[window %s starts at tick %d, game %s; tracking %d entities]\n", w, p.Tick, clock(gameT()), len(tr))
			}
		}
		if t, ok := trByIdx[e.GetIndex()]; ok && w != "" {
			t.updates++
			t.last = p.Tick
			cur := snap(e)
			for k, v := range cur {
				if old, ok := t.prev[k]; !ok || old != v {
					s := t.fields[k]
					if s == nil {
						s = &fieldStat{}
						t.fields[k] = s
					} else {
						s.gaps = append(s.gaps, int(p.Tick-s.lastTick))
					}
					s.changes++
					s.lastTick = p.Tick
					if len(s.samples) < 5 {
						vv := v
						if len(vv) > 40 {
							vv = vv[:40] + "…"
						}
						s.samples = append(s.samples, fmt.Sprintf("[%s %s]", clock(gameT()), vv))
					}
				}
			}
			t.prev = cur
			if op.Flag(manta.EntityOpDeleted) {
				fmt.Printf("  (entity #%d %s deleted at %s)\n", t.idx, t.label, clock(gameT()))
			}
		}
		return nil
	})

	// ---------- combat log ----------
	clTypes := map[string]int{}
	type logDeath struct {
		tick     uint32
		ts       float64
		name     string
		attacker string
	}
	var logDeaths []logDeath
	var tsFrac = map[int]int{}
	type heroHit struct {
		tick     uint32
		attacker int32
		target   string
	}
	var logDeathAtt []string
	var heroAutoHits []heroHit
	clRows := 0
	var abilityRows []struct {
		tick uint32
		name string
	}
	p.Callbacks.OnCMsgDOTACombatLogEntry(func(m *dota.CMsgDOTACombatLogEntry) error {
		ts := float64(m.GetTimestamp())
		if ts > 0 && len(offsets) < 50 {
			offsets = append(offsets, ts-rawTime())
		}
		typ := strings.TrimPrefix(m.GetType().String(), "DOTA_COMBATLOG_")
		clTypes[typ]++
		tsFrac[int(math.Round(math.Mod(ts*tps, 1)*100))]++
		att, tgt, inf, src := clName(m.GetAttackerName()), clName(m.GetTargetName()), clName(m.GetInflictorName()), clName(m.GetDamageSourceName())
		if typ == "DEATH" && (strings.Contains(tgt, "creep") || strings.Contains(tgt, "neutral")) {
			logDeaths = append(logDeaths, logDeath{p.Tick, ts, tgt, att})
		}
		if typ == "DAMAGE" && (inf == "" || inf == "dota_unknown") && m.GetIsAttackerHero() && !m.GetIsAttackerIllusion() && !m.GetIsTargetBuilding() {
			if id, ok := heroIdx[att]; ok {
				heroAutoHits = append(heroAutoHits, heroHit{p.Tick, id, tgt})
			}
		}
		if typ == "ABILITY" {
			abilityRows = append(abilityRows, struct {
				tick uint32
				name string
			}{p.Tick, inf})
		}
		if typ == "DEATH" {
			logDeathAtt = append(logDeathAtt, att)
		}
		if len(offsets) > 0 && gameStart > 0 {
			if w := winOf(ts - gameStart); w != "" && clRows < 2000 && (strings.Contains(att, *heroName) || strings.Contains(tgt, *heroName) || typ == "DEATH" || typ == "ABILITY" || typ == "DAMAGE" && strings.HasPrefix(att, "npc_dota_hero_")) {
				clRows++
				fmt.Printf("CLOG %-5s log_t=%s parse_tick=%d parse_t=%s %-15s att=%s tgt=%s inflictor=%q src=%s value=%d health_after=%d att_hero=%v tgt_hero=%v loc=(%.0f,%.0f)\n",
					w, clock(ts-gameStart), p.Tick, clock(gameT()), typ, att, tgt, inf, src, m.GetValue(), m.GetHealth(), m.GetIsAttackerHero(), m.GetIsTargetHero(), m.GetLocationX(), m.GetLocationY())
			}
		}
		return nil
	})

	// ---------- messages that carry attacks, projectiles and animations ----------
	inWin := func() string {
		if len(offsets) == 0 || gameStart == 0 {
			return ""
		}
		return winOf(gameT())
	}
	rows := map[string]int{}
	show := func(kind string, w string) bool {
		if w == "" || rows[kind+w] >= 60 {
			return false
		}
		rows[kind+w]++
		return true
	}
	p.Callbacks.OnCDOTAUserMsg_TE_Projectile(func(m *dota.CDOTAUserMsg_TE_Projectile) error {
		if m.GetIsAttack() {
			if e := p.FindEntityByHandle(uint64(m.GetSource())); e != nil && strings.HasPrefix(e.GetClassName(), "CDOTA_Unit_Hero_") {
				tn := ""
				if te := p.FindEntityByHandle(uint64(m.GetTarget())); te != nil {
					tn = unitName(te)
				}
				attackProj[e.GetIndex()] = append(attackProj[e.GetIndex()], p.Tick)
				attackProjTgt[e.GetIndex()] = append(attackProjTgt[e.GetIndex()], tn)
				projSpeed[e.GetIndex()] = append(projSpeed[e.GetIndex()], m.GetMoveSpeed())
			}
		}
		if w := inWin(); show("proj", w) {
			fmt.Printf("TE_PROJECTILE %-5s t=%s tick=%d src=%s tgt=%s is_attack=%v speed=%d launch_tick=%d expire_time=%.2f maximpact=%.2f ability=%d dodgeable=%v handle=%d\n",
				w, clock(gameT()), p.Tick, ref(m.GetSource()), ref(m.GetTarget()), m.GetIsAttack(), m.GetMoveSpeed(), m.GetLaunchTick(), m.GetExpireTime(), m.GetMaximpacttime(), m.GetAbility(), m.GetDodgeable(), m.GetHandle())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_ProjectileLoc(func(m *dota.CDOTAUserMsg_TE_ProjectileLoc) error {
		if w := inWin(); show("projloc", w) {
			fmt.Printf("TE_PROJECTILE_LOC %-5s t=%s src=%s tgt=%s is_attack=%v speed=%d launch_tick=%d\n", w, clock(gameT()), ref(m.GetSource()), ref(m.GetTarget()), m.GetIsAttack(), m.GetMoveSpeed(), m.GetLaunchTick())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_DestroyProjectile(func(m *dota.CDOTAUserMsg_TE_DestroyProjectile) error {
		if w := inWin(); show("projdel", w) {
			fmt.Printf("TE_DESTROY_PROJECTILE %-5s t=%s tick=%d handle=%d\n", w, clock(gameT()), p.Tick, m.GetHandle())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_UnitAnimation(func(m *dota.CDOTAUserMsg_TE_UnitAnimation) error {
		e := p.FindEntityByHandle(uint64(m.GetEntity()))
		if e == nil {
			e = p.FindEntity(int32(m.GetEntity() & 0x3fff))
		}
		if e != nil && strings.HasPrefix(e.GetClassName(), "CDOTA_Unit_Hero_") {
			id := e.GetIndex()
			if activityByHero[id] == nil {
				activityByHero[id] = map[int32]int{}
			}
			activityByHero[id][m.GetActivity()]++
			if m.GetActivity() == 1503 || m.GetActivity() == 1504 {
				attackAnim[id] = append(attackAnim[id], p.Tick)
			}
		}
		if w := inWin(); show("anim", w) {
			fmt.Printf("TE_UNIT_ANIMATION %-5s t=%s tick=%d unit=%s activity=%d castpoint=%.3f playbackrate=%.3f type=%d seq_variant=%d lag_comp=%.3f\n",
				w, clock(gameT()), p.Tick, ref(m.GetEntity()), m.GetActivity(), m.GetCastpoint(), m.GetPlaybackrate(), m.GetType(), m.GetSequenceVariant(), m.GetLagCompensationTime())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_UnitAnimationEnd(func(m *dota.CDOTAUserMsg_TE_UnitAnimationEnd) error {
		if w := inWin(); show("animend", w) {
			fmt.Printf("TE_UNIT_ANIMATION_END %-5s t=%s tick=%d unit=%s snap=%v\n", w, clock(gameT()), p.Tick, ref(m.GetEntity()), m.GetSnap())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_UnitEvent(func(m *dota.CDOTAUserMsg_UnitEvent) error {
		if m.GetMsgType() == dota.EDotaEntityMessages_DOTA_UNIT_SPEECH {
			return nil
		}
		if w := inWin(); show("unitevent", w) {
			g := m.GetAddGesture()
			fmt.Printf("UNIT_EVENT %-5s t=%s tick=%d unit=%s type=%s gesture_activity=%d rate=%.2f\n", w, clock(gameT()), p.Tick, ref(uint32(m.GetEntityIndex())), m.GetMsgType(), g.GetActivity(), g.GetPlaybackRate())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_CreateLinearProjectile(func(m *dota.CDOTAUserMsg_CreateLinearProjectile) error {
		if w := inWin(); show("linear", w) {
			fmt.Printf("LINEAR_PROJECTILE %-5s t=%s src=%s origin=(%.0f,%.0f) vel=(%.0f,%.0f) dist=%.0f\n", w, clock(gameT()), ref(uint32(m.GetEntindex())), m.GetOrigin().GetX(), m.GetOrigin().GetY(), m.GetVelocity().GetX(), m.GetVelocity().GetY(), m.GetDistance())
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_DotaBloodImpact(func(m *dota.CDOTAUserMsg_TE_DotaBloodImpact) error {
		if w := inWin(); show("blood", w) {
			fmt.Printf("BLOOD_IMPACT %-5s t=%s tick=%d unit=%s\n", w, clock(gameT()), p.Tick, ref(m.GetEntity()))
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_SpectatorPlayerUnitOrders(func(m *dota.CDOTAUserMsg_SpectatorPlayerUnitOrders) error {
		if w := inWin(); show("order", w) {
			pos := m.GetPosition()
			fmt.Printf("UNIT_ORDER %-5s t=%s tick=%d order_type=%d units=%v target=%s ability=%s pos=(%.0f,%.0f)\n", w, clock(gameT()), p.Tick, m.GetOrderType(), m.GetUnits(), ref(uint32(m.GetTargetIndex())), ref(uint32(m.GetAbilityId())), pos.GetX(), pos.GetY())
		}
		return nil
	})

	if err := p.Start(); err != nil {
		log.Printf("parse ended: %v", err)
	}
	if curWin != "" {
		flush(curWin)
	}

	// ---------- whole-match summaries ----------
	fmt.Printf("\n################ WHOLE MATCH ################\nbuild=%d ticks=%d gameStart=%.2f offset=%.3f\n", p.GameBuild, p.Tick, gameStart, off())
	type kv struct {
		k string
		v int
	}
	sorted := func(m map[string]int) []kv {
		var o []kv
		for k, v := range m {
			o = append(o, kv{k, v})
		}
		sort.Slice(o, func(a, b int) bool { return o[a].v > o[b].v })
		return o
	}
	fmt.Println("\n== combat log types")
	for _, x := range sorted(clTypes) {
		fmt.Printf("  %-28s %d\n", x.k, x.v)
	}
	fmt.Printf("  timestamp position inside a tick (fraction of 1/30 s, x100) -> rows: %v\n", tsFrac)
	fmt.Println("\n== messages decoded (whole match)")
	for _, x := range sorted(msgCount) {
		fmt.Printf("  %-52s %d\n", x.k, x.v)
	}
	fmt.Println("\n== entity classes created (units only)")
	for _, x := range sorted(classCount) {
		if strings.Contains(x.k, "Creep") || strings.Contains(x.k, "Hero_") || strings.Contains(x.k, "Courier") || strings.Contains(x.k, "Roshan") {
			fmt.Printf("  %-52s %d\n", x.k, x.v)
		}
	}
	fmt.Println("\n== hero animation activities seen in TE_UnitAnimation (whole match, all heroes summed)")
	act := map[string]int{}
	for _, m := range activityByHero {
		for a, c := range m {
			act[fmt.Sprint(a)] += c
		}
	}
	for _, x := range sorted(act) {
		fmt.Printf("  activity %-6s %d\n", x.k, x.v)
	}

	// last-hit tie: combat-log creep DEATH rows vs creep entities whose life ended in the same parse tick
	byTick := map[uint32][]*entDeath{}
	for _, d := range entDeaths {
		byTick[d.tick] = append(byTick[d.tick], d)
	}
	var unique, ambiguous, none int
	gapHist := map[int]int{}
	for _, ld := range logDeaths {
		var cands []*entDeath
		for dt := -2; dt <= 2; dt++ {
			for _, d := range byTick[uint32(int(ld.tick)+dt)] {
				if !d.used && d.name == ld.name {
					cands = append(cands, d)
				}
			}
		}
		switch {
		case len(cands) == 1:
			unique++
			cands[0].used = true
			gapHist[int(cands[0].tick)-int(ld.tick)]++
		case len(cands) > 1:
			ambiguous++
			cands[0].used = true
		default:
			none++
		}
	}
	fmt.Printf("\n== last-hit tie test: combat-log creep deaths %d, entity creep deaths %d\n", len(logDeaths), len(entDeaths))
	fmt.Printf("  matched to exactly one entity (same unit name, within ±2 parse ticks): %d (%.1f%%)\n", unique, 100*float64(unique)/float64(len(logDeaths)))
	fmt.Printf("  several candidates (same name, same tick): %d (%.1f%%)   no candidate: %d (%.1f%%)\n", ambiguous, 100*float64(ambiguous)/float64(len(logDeaths)), none, 100*float64(none)/float64(len(logDeaths)))
	fmt.Printf("  entity-death tick minus log tick -> count: %v\n", gapHist)

	// set-exact test: group log deaths and entity deaths by (tick, unit name); a group is exact when counts are equal
	// and every log row in it names the same killer (then which row goes to which entity cannot change the picture)
	type gk struct {
		t uint32
		n string
	}
	lg, eg, kill := map[gk]int{}, map[gk]int{}, map[gk]map[string]bool{}
	for _, ld := range logDeaths {
		k := gk{ld.tick, ld.name}
		lg[k]++
		if kill[k] == nil {
			kill[k] = map[string]bool{}
		}
		kill[k][ld.attacker] = true
	}
	for _, d := range entDeaths {
		eg[gk{d.tick, d.name}]++
	}
	var exactRows, sameKillerAmb, diffKillerAmb, cntMismatch int
	for k, c := range lg {
		switch {
		case eg[k] == c && c == 1:
			exactRows += c
		case eg[k] == c && len(kill[k]) == 1:
			sameKillerAmb += c
		case eg[k] == c:
			diffKillerAmb += c
		default:
			cntMismatch += c
		}
	}
	nd := float64(len(logDeaths))
	fmt.Printf("  grouped by (tick, unit name): one-to-one %d (%.1f%%), several creeps but one killer %d (%.1f%%), several creeps and several killers %d (%.1f%%), count mismatch %d (%.1f%%)\n",
		exactRows, 100*float64(exactRows)/nd, sameKillerAmb, 100*float64(sameKillerAmb)/nd, diffKillerAmb, 100*float64(diffKillerAmb)/nd, cntMismatch, 100*float64(cntMismatch)/nd)
	_ = logDeathAtt

	// casts: ability phase start (entity) vs the combat-log ABILITY row
	fmt.Printf("\n== ability entities: m_bInAbilityPhase went true %d times; m_flCastStartTime changed %d times (whole match)\n", len(phaseStarts), castStartChanges)
	for i, ps := range phaseStarts {
		if i >= 8 {
			break
		}
		fmt.Printf("  phase start tick=%d ability=%s\n", ps.tick, ps.name)
	}

	// phase start -> combat-log ABILITY row for the same ability (that gap is the real cast point, plus latency)
	var castGaps []int
	matchedCasts := 0
	for _, ps := range phaseStarts {
		for _, ar := range abilityRows {
			if ar.tick >= ps.tick && ar.tick <= ps.tick+3*tps && ar.name == ps.name {
				matchedCasts++
				castGaps = append(castGaps, int(ar.tick-ps.tick))
				break
			}
		}
	}
	sort.Ints(castGaps)
	fmt.Printf("  combat-log ABILITY rows %d; phase starts followed by the same ability's log row within 3 s: %d (%.1f%%)\n", len(abilityRows), matchedCasts, 100*float64(matchedCasts)/float64(len(phaseStarts)))
	if len(castGaps) > 0 {
		fmt.Printf("  phase start → cast (ticks): p10 %d / median %d / p90 %d\n", castGaps[len(castGaps)/10], castGaps[len(castGaps)/2], castGaps[len(castGaps)*9/10])
	}

	// auto-attack tie: hero damage with no inflictor vs an attack animation or attack projectile from that hero up to 2 s before
	near := func(ts []uint32, t uint32) (bool, int) {
		i := sort.Search(len(ts), func(i int) bool { return ts[i] > t })
		if i == 0 {
			return false, 0
		}
		g := int(t - ts[i-1])
		return g <= 2*tps, g
	}
	var withAnim, withProj, withEither, projSameTgt int
	var projGaps []int
	var animGaps []int
	for _, h := range heroAutoHits {
		a, g := near(attackAnim[h.attacker], h.tick)
		pr, pg := near(attackProj[h.attacker], h.tick)
		if pr {
			// same target as the projectile?
			ts := attackProj[h.attacker]
			i := sort.Search(len(ts), func(i int) bool { return ts[i] > h.tick }) - 1
			if attackProjTgt[h.attacker][i] == h.target {
				projSameTgt++
				projGaps = append(projGaps, pg)
			}
		}
		if a {
			withAnim++
			animGaps = append(animGaps, g)
		}
		if pr {
			withProj++
		}
		if a || pr {
			withEither++
		}
	}
	sort.Ints(animGaps)
	n := float64(len(heroAutoHits))
	fmt.Printf("\n== auto-attack tie test: hero right-click damage rows %d\n", len(heroAutoHits))
	fmt.Printf("  with an attack animation (activity 1503/1504) from the same hero ≤2 s before: %d (%.1f%%)\n", withAnim, 100*float64(withAnim)/n)
	fmt.Printf("  with an attack projectile from the same hero ≤2 s before: %d (%.1f%%)\n", withProj, 100*float64(withProj)/n)
	fmt.Printf("  with either: %d (%.1f%%)\n", withEither, 100*float64(withEither)/n)
	if len(animGaps) > 0 {
		fmt.Printf("  animation start → damage, ticks: p10 %d / median %d / p90 %d\n", animGaps[len(animGaps)/10], animGaps[len(animGaps)/2], animGaps[len(animGaps)*9/10])
	}
	sort.Ints(projGaps)
	fmt.Printf("  projectile with the same target as the damage row: %d (%.1f%%)\n", projSameTgt, 100*float64(projSameTgt)/n)
	if len(projGaps) > 0 {
		fmt.Printf("  projectile launch → damage, ticks: p10 %d / median %d / p90 %d\n", projGaps[len(projGaps)/10], projGaps[len(projGaps)/2], projGaps[len(projGaps)*9/10])
	}
	totalAnim, totalProj := 0, 0
	for _, v := range attackAnim {
		totalAnim += len(v)
	}
	for _, v := range attackProj {
		totalProj += len(v)
	}
	fmt.Printf("  hero attack animations %d, attack projectiles from heroes %d\n", totalAnim, totalProj)
}
