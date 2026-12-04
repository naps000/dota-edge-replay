package main

// motion.go: the optional "motion" block (-motion). Real events with exact game time, read from the replay rather than
// inferred: attacks (start, time to hit, landing, target, ranged, projectile speed), every damage instance, every
// death with its killer and last-hit / deny, and every cast (start, cast point, slot, aim). Units are referenced
// through a unit table with one row per entity life, so a creep's last hit names the exact creep and its track.
//
// Sources (see step1-report.md): TE_UnitAnimation (attack/cast start and cast point), TE_Projectile (ranged launch,
// target entity, speed), TE_DotaBloodImpact (the entity a melee hit landed on), the combat log (damage, deaths, casts;
// names only, no entity ids), ability entities' m_bInAbilityPhase (cast start), player unit orders (aim).
// Without -motion none of this runs and the output is unchanged.

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

const (
	actAttack, actAttack2 = 1503, 1504
	actCast1, actCast6    = 1510, 1515
)

// unit kinds in the unit table
const (
	kHero = iota
	kIllusion
	kLane
	kSiege
	kNeutral
	kSummon
	kBuilding
	kCourier
	kBoss
	kWard
	kOther
)

type life struct {
	id       int // row in the output unit table, -1 until referenced
	idx      int32
	class    string
	name     string
	team     int
	illusion bool
	ranged   int // 1 melee, 2 ranged, 0 unknown
	born     uint32
	bornRaw  float64
	died     uint32 // parse tick the life ended (life state left 0, or deleted while alive); 0 = never
	diedRaw  float64
	gone     bool
	x, y     float64
	track    int // index into the extractor's creep tracks, -1 none
	shotProj bool
	lastDmg  float64   // m_flLastDamageTime as last seen
	dmgTimes []float64 // every distinct m_flLastDamageTime: the exact server time this unit took damage
	hp       float64
	hpDrops  []float64 // raw clock of every snapshot where health went down (15 per second at best)
}

type cand struct {
	l    *life
	x, y float64
}

type mAnim struct {
	tick    uint32
	raw     float64
	l       *life
	act     int32
	cp      float64 // seconds from start to the hit / launch, already scaled by playback rate
	cast    bool
	gesture bool
	x, y    float64
}

type mProj struct {
	tick     uint32
	raw      float64
	src, tgt *life
	speed    int32
	attack   bool
	used     bool
	dist     float64
}

type mLog struct {
	tick       uint32
	ts         float64
	typ        dota.DOTA_COMBATLOG_TYPES
	att, tgt   string
	inf        string
	srcName    string
	value      int32
	hp         int32
	attIll     bool
	tgtIll     bool
	attTeam    int
	tgtTeam    int
	attC, tgtC []cand
	used       bool
	attack     int // linked attack row, -1
	src, dst   *life
}

type mOrder struct {
	tick    uint32
	ability string
	x, y    float64
	tgt     *life
	ground  bool
}

type mPhase struct {
	tick    uint32
	raw     float64
	owner   *life
	ability string
	item    bool
	used    bool
}

type motion struct {
	p       *manta.Parser
	rawTime func() float64
	unit    func(e *manta.Entity) string
	ent     func(e *manta.Entity) string

	cur      map[int32]*life
	lives    []*life
	byName   map[string][]*life
	anims    []*mAnim
	animEnd  map[*life][]uint32
	projs    []*mProj
	blood    map[uint32][]*life
	logs     []*mLog
	orders   map[int32][]*mOrder // unit entity index -> cast orders
	phases   []*mPhase
	inPhase  map[int32]bool
	trackOf  map[int]*life // creep track index -> life
	abOwner  map[int32]*life
	bloodPos map[uint32][]cand
}

func newMotion(p *manta.Parser, rawTime func() float64, unit, ent func(e *manta.Entity) string) *motion {
	m := &motion{p: p, rawTime: rawTime, unit: unit, ent: ent, cur: map[int32]*life{}, byName: map[string][]*life{},
		animEnd: map[*life][]uint32{}, blood: map[uint32][]*life{}, bloodPos: map[uint32][]cand{}, orders: map[int32][]*mOrder{}, inPhase: map[int32]bool{}, trackOf: map[int]*life{}, abOwner: map[int32]*life{}}
	m.register()
	return m
}

func isUnitClass(cn string) bool {
	if strings.HasPrefix(cn, "CDOTA_Unit_Announcer") || strings.HasPrefix(cn, "CDOTA_BaseNPC_Shop") || cn == "CDOTA_BaseNPC_Filler" || cn == "CDOTA_Unit_Fountain" {
		return false
	}
	return strings.HasPrefix(cn, "CDOTA_BaseNPC") || strings.HasPrefix(cn, "CDOTA_Unit_") || strings.HasPrefix(cn, "CDOTA_NPC_")
}

func (m *motion) lifeOf(e *manta.Entity) *life {
	if e == nil {
		return nil
	}
	return m.cur[e.GetIndex()]
}

func (m *motion) byHandle(h uint32) *life {
	if h == 0 || h == nullHandle || h == 0xffffffff {
		return nil
	}
	e := m.p.FindEntityByHandle(uint64(h))
	if e == nil {
		e = m.p.FindEntity(int32(h & 0x3fff))
	}
	return m.lifeOf(e)
}

// onEntity keeps one life per unit entity: name, team, position, when it died.
func (m *motion) onEntity(e *manta.Entity, op manta.EntityOp) {
	cn := e.GetClassName()
	idx := e.GetIndex()
	if strings.HasPrefix(cn, "CDOTA_Ability_") || strings.HasPrefix(cn, "CDOTA_Item") || strings.HasPrefix(cn, "CDOTABaseAbility") {
		v, ok := e.GetBool("m_bInAbilityPhase")
		if ok && v && !m.inPhase[idx] {
			name := m.ent(e)
			owner := m.ownerOf(idx, strings.HasPrefix(name, "item_"))
			m.phases = append(m.phases, &mPhase{tick: m.p.Tick, raw: m.rawTime(), owner: owner, ability: strings.TrimPrefix(name, "item_"), item: strings.HasPrefix(name, "item_")})
		}
		if ok {
			m.inPhase[idx] = v
		}
		if op.Flag(manta.EntityOpDeleted) {
			delete(m.inPhase, idx)
		}
		return
	}
	if !isUnitClass(cn) {
		return
	}
	l := m.cur[idx]
	if op.Flag(manta.EntityOpCreated) || l == nil {
		if l != nil && !l.gone {
			m.end(l)
		}
		l = &life{id: -1, idx: idx, class: cn, team: int(num(e, "m_iTeamNum")), born: m.p.Tick, bornRaw: m.rawTime(), track: -1}
		m.cur[idx] = l
		m.lives = append(m.lives, l)
		if num(e, "m_lifeState") != 0 && !strings.HasPrefix(cn, "CDOTA_Unit_Hero_") {
			l.died, l.diedRaw = m.p.Tick, m.rawTime() // created dead (e.g. placeholder); never a candidate
		}
	}
	if l.name == "" {
		if n := m.unit(e); n != "" {
			l.name = n
			m.byName[n] = append(m.byName[n], l)
		}
	}
	if strings.HasPrefix(cn, "CDOTA_Unit_Hero_") {
		h := handleOf(e, "m_hReplicatingOtherHeroModel")
		l.illusion = h != nullHandle && h != 0
	}
	if l.ranged == 0 {
		if c := num(e, "m_iAttackCapabilities"); c == 1 || c == 2 {
			l.ranged = int(c)
		}
	}
	if x, y, ok := worldXY(e); ok && (x != 0 || y != 0) {
		l.x, l.y = x, y
	}
	if v := num(e, "m_flLastDamageTime"); v > 0 && v != l.lastDmg {
		l.lastDmg = v
		l.dmgTimes = append(l.dmgTimes, v)
	}
	if hp := num(e, "m_iHealth"); !math.IsNaN(hp) {
		if hp < l.hp {
			l.hpDrops = append(l.hpDrops, m.rawTime())
		}
		l.hp = hp
	}
	alive := num(e, "m_lifeState") == 0
	if strings.HasPrefix(cn, "CDOTA_Unit_Hero_") {
		// heroes respawn on the same entity: their deaths come from the combat log, the life never ends
	} else if l.died == 0 && (!alive || op.Flag(manta.EntityOpDeleted)) {
		l.died, l.diedRaw = m.p.Tick, m.rawTime()
	}
	if op.Flag(manta.EntityOpDeleted) {
		m.end(l)
		delete(m.cur, idx)
	}
}

// ownerOf finds the unit whose ability list or inventory holds this ability / item entity (abilities carry no owner
// handle). Heroes are searched first; the answer is cached for abilities (they never change hands).
func (m *motion) ownerOf(abIdx int32, item bool) *life {
	if l, ok := m.abOwner[abIdx]; ok && !item {
		return l
	}
	holds := func(l *life) bool {
		e := m.p.FindEntity(l.idx)
		if e == nil {
			return false
		}
		key, n := "m_vecAbilities.%04d", 35
		if item {
			key, n = "m_hItems.%04d", 19
		}
		for i := 0; i < n; i++ {
			h, ok := e.Get(fmt.Sprintf(key, i)).(uint32)
			if !ok {
				if i > 0 && !item {
					break
				}
				continue
			}
			if h != nullHandle && handle2idx(uint64(h)) == abIdx {
				return true
			}
		}
		return false
	}
	for pass := 0; pass < 2; pass++ {
		for _, l := range m.cur {
			isHero := strings.HasPrefix(l.class, "CDOTA_Unit_Hero_")
			if isHero == (pass == 0) && !l.gone && holds(l) {
				m.abOwner[abIdx] = l
				return l
			}
		}
	}
	m.abOwner[abIdx] = nil
	return nil
}

func (m *motion) end(l *life) {
	l.gone = true
	if l.died == 0 && !strings.HasPrefix(l.class, "CDOTA_Unit_Hero_") {
		l.died, l.diedRaw = m.p.Tick, m.rawTime()
	}
}

// candidates for a combat-log name right now: live units of that name, plus those that ended in the last 4 ticks.
func (m *motion) cands(name string, illusion bool) []cand {
	ls := m.byName[name]
	var o []cand
	keep := ls[:0]
	for _, l := range ls {
		recent := l.died != 0 && m.p.Tick-l.died <= 4
		if l.gone && !recent {
			if m.p.Tick-l.died > 300 {
				continue // drop from the index for good
			}
		}
		keep = append(keep, l)
		if (l.died == 0 || recent) && l.illusion == illusion {
			o = append(o, cand{l, l.x, l.y})
		}
	}
	m.byName[name] = keep
	return o
}

func (m *motion) register() {
	p := m.p
	p.Callbacks.OnCDOTAUserMsg_TE_UnitAnimation(func(msg *dota.CDOTAUserMsg_TE_UnitAnimation) error {
		l := m.byHandle(msg.GetEntity())
		if l == nil {
			return nil
		}
		a := msg.GetActivity()
		if a == actAttack || a == actAttack2 || a >= actCast1 && a <= actCast6 {
			m.anims = append(m.anims, &mAnim{tick: p.Tick, raw: m.rawTime(), l: l, act: a, cp: float64(msg.GetCastpoint()), cast: a >= actCast1, x: l.x, y: l.y})
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_UnitAnimationEnd(func(msg *dota.CDOTAUserMsg_TE_UnitAnimationEnd) error {
		if l := m.byHandle(msg.GetEntity()); l != nil {
			m.animEnd[l] = append(m.animEnd[l], p.Tick)
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_UnitEvent(func(msg *dota.CDOTAUserMsg_UnitEvent) error {
		if msg.GetMsgType() != dota.EDotaEntityMessages_DOTA_UNIT_ADD_GESTURE {
			return nil
		}
		a := msg.GetAddGesture().GetActivity()
		if a != actAttack && a != actAttack2 {
			return nil
		}
		if l := m.cur[msg.GetEntityIndex()]; l != nil {
			m.anims = append(m.anims, &mAnim{tick: p.Tick, raw: m.rawTime(), l: l, act: a, cp: -1, gesture: true})
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_Projectile(func(msg *dota.CDOTAUserMsg_TE_Projectile) error {
		src, tgt := m.byHandle(msg.GetSource()), m.byHandle(msg.GetTarget())
		if src == nil {
			return nil
		}
		if msg.GetIsAttack() {
			src.shotProj = true
		}
		pr := &mProj{tick: p.Tick, raw: m.rawTime(), src: src, tgt: tgt, speed: msg.GetMoveSpeed(), attack: msg.GetIsAttack(), dist: -1}
		if tgt != nil {
			pr.dist = math.Hypot(tgt.x-src.x, tgt.y-src.y)
		}
		m.projs = append(m.projs, pr)
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_TE_DotaBloodImpact(func(msg *dota.CDOTAUserMsg_TE_DotaBloodImpact) error {
		if l := m.byHandle(msg.GetEntity()); l != nil {
			m.blood[p.Tick] = append(m.blood[p.Tick], l)
			m.bloodPos[p.Tick] = append(m.bloodPos[p.Tick], cand{l, l.x, l.y})
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_SpectatorPlayerUnitOrders(func(msg *dota.CDOTAUserMsg_SpectatorPlayerUnitOrders) error {
		const castPosition, castTarget, castTargetTree = 5, 6, 7
		ot := msg.GetOrderType()
		if ot != castPosition && ot != castTarget && ot != castTargetTree {
			return nil
		}
		ae := p.FindEntity(msg.GetAbilityId())
		if ae == nil {
			return nil
		}
		o := &mOrder{tick: p.Tick, ability: strings.TrimPrefix(m.ent(ae), "item_"), ground: ot == castPosition}
		if pos := msg.GetPosition(); pos != nil && ot == castPosition {
			o.x, o.y = float64(pos.GetX()), float64(pos.GetY())
		} else if te := p.FindEntity(msg.GetTargetIndex()); te != nil {
			o.x, o.y, _ = worldXY(te)
			o.tgt = m.lifeOf(te)
		}
		for _, u := range msg.GetUnits() {
			m.orders[u] = append(m.orders[u], o)
		}
		return nil
	})
}

// onLog records combat-log rows the block needs, with the units each name could mean right now.
func (m *motion) onLog(msg *dota.CMsgDOTACombatLogEntry, clName func(uint32) string) {
	t := msg.GetType()
	switch t {
	case dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DAMAGE, dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DEATH,
		dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ABILITY, dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ITEM:
	default:
		return
	}
	r := &mLog{tick: m.p.Tick, ts: float64(msg.GetTimestamp()), typ: t, att: clName(msg.GetAttackerName()), tgt: clName(msg.GetTargetName()),
		inf: clName(msg.GetInflictorName()), srcName: clName(msg.GetDamageSourceName()), value: int32(msg.GetValue()), hp: msg.GetHealth(), attIll: msg.GetIsAttackerIllusion(),
		tgtIll: msg.GetIsTargetIllusion(), attTeam: int(msg.GetAttackerTeam()), tgtTeam: int(msg.GetTargetTeam()), attack: -1}
	if r.inf == "dota_unknown" {
		r.inf = ""
	}
	if t == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ABILITY && noiseAbilities[r.inf] {
		return
	}
	r.attC = m.cands(r.att, r.attIll)
	if r.tgt != "" && r.tgt != "dota_unknown" {
		r.tgtC = m.cands(r.tgt, r.tgtIll)
	}
	m.logs = append(m.logs, r)
}

// ---------- resolution and output ----------

type motionStats struct {
	Attacks, AttacksAnim, AttacksGesture, AttacksProjOnly                    int
	AttacksLanded, AttacksLandedNoLog, AttacksCancelled, AttacksNoHit        int
	AutoHits, AutoHitsLinked                                                 int
	Damage, DamageDstExact, DamageDstNearest                                 int
	Deaths, CreepDeaths, LastHits, Denies, LHTied                            int
	TieMethods, LHTieMethods                                                 map[string]int
	MultiKiller, MultiKillerResolved                                         int
	PhaseStarts, PhaseNoOwner                                                int
	Casts, CastsWithPhase, CastsInstant, CastsCancelled, CastsSlot, CastsAim int
	LHScoreboard, DNScoreboard                                               int
}

func near2(c []cand, x, y float64, skip map[*life]bool) *life {
	var best *life
	bd := math.Inf(1)
	for _, k := range c {
		if skip != nil && skip[k.l] {
			continue
		}
		if d := math.Hypot(k.x-x, k.y-y); d < bd {
			bd, best = d, k.l
		}
	}
	return best
}

func hasCand(c []cand, l *life) bool {
	for _, k := range c {
		if k.l == l {
			return true
		}
	}
	return false
}

func posIn(c []cand, l *life) (float64, float64) {
	for _, k := range c {
		if k.l == l {
			return k.x, k.y
		}
	}
	return l.x, l.y
}

func kindOf(l *life, heroSlot func(int32) int) int {
	cn := l.class
	switch {
	case strings.HasPrefix(cn, "CDOTA_Unit_Hero_"):
		if heroSlot(l.idx) >= 0 && !l.illusion {
			return kHero
		}
		return kIllusion
	case cn == "CDOTA_BaseNPC_Creep_Lane":
		return kLane
	case cn == "CDOTA_BaseNPC_Creep_Siege":
		return kSiege
	case cn == "CDOTA_BaseNPC_Creep_Neutral":
		return kNeutral
	case cn == "CDOTA_BaseNPC_Tower" || cn == "CDOTA_BaseNPC_Barracks" || cn == "CDOTA_BaseNPC_Fort" || cn == "CDOTA_BaseNPC_Building" || cn == "CDOTA_BaseNPC_Watch_Tower":
		return kBuilding
	case cn == "CDOTA_Unit_Courier":
		return kCourier
	case cn == "CDOTA_Unit_Roshan" || cn == "CDOTA_Unit_Miniboss":
		return kBoss
	case strings.Contains(cn, "Observer_Ward"):
		return kWard
	case strings.Contains(cn, "Creep") || strings.HasPrefix(cn, "CDOTA_BaseNPC") || strings.HasPrefix(cn, "CDOTA_NPC_"):
		return kSummon
	}
	return kOther
}

func isCreepKind(k int) bool { return k == kLane || k == kSiege || k == kNeutral || k == kSummon }

// build resolves everything and returns the output block. gt converts a parse-time raw clock to game ticks,
// gtLog a combat-log timestamp; heroSlot maps a hero entity index to its slot (-1 for anything else);
// outTrack maps an internal creep track index to its index in the output (-1 when trimmed).
func (m *motion) build(gt func(raw float64) int32, gtLog func(ts float64) int32, heroSlot func(int32) int, outTrack map[int]int,
	endTick int32, lhFinal, dnFinal []int32) (map[string]interface{}, motionStats) {
	st := motionStats{TieMethods: map[string]int{}, LHTieMethods: map[string]int{}}
	names, nameIdx := []string{}, map[string]int{}
	nm := func(s string) int32 {
		if s == "" {
			return -1
		}
		if i, ok := nameIdx[s]; ok {
			return int32(i)
		}
		nameIdx[s] = len(names)
		names = append(names, s)
		return int32(len(names) - 1)
	}
	for ti, l := range m.trackOf {
		if o, ok := outTrack[ti]; ok && o >= 0 && (l.track < 0 || o < l.track) {
			l.track = o
		}
	}
	var units []*life
	ref := func(l *life) int32 {
		if l == nil {
			return -1
		}
		if l.id < 0 {
			l.id = len(units)
			units = append(units, l)
		}
		return int32(l.id)
	}
	inGame := func(t int32) bool { return t >= -90*30 && t <= endTick+90 }

	// index log rows
	dmgByAtt := map[string][]*mLog{}
	for _, r := range m.logs {
		if r.typ == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DAMAGE && r.inf == "" {
			dmgByAtt[r.att] = append(dmgByAtt[r.att], r)
		}
	}
	projBySrc := map[*life][]*mProj{}
	for _, pr := range m.projs {
		if pr.attack {
			projBySrc[pr.src] = append(projBySrc[pr.src], pr)
		}
	}
	findDmg := func(att string, from, to uint32, ok func(r *mLog) bool) *mLog {
		rs := dmgByAtt[att]
		i := sort.Search(len(rs), func(i int) bool { return rs[i].tick >= from })
		for ; i < len(rs) && rs[i].tick <= to; i++ {
			if !rs[i].used && ok(rs[i]) {
				return rs[i]
			}
		}
		return nil
	}
	nextAnimAfter := map[*mAnim]uint32{} // next animation or animation end of the same unit
	{
		byL := map[*life][]uint32{}
		for _, a := range m.anims {
			if !a.gesture {
				byL[a.l] = append(byL[a.l], a.tick)
			}
		}
		for l, e := range m.animEnd {
			byL[l] = append(byL[l], e...)
		}
		for _, v := range byL {
			sort.Slice(v, func(i, j int) bool { return v[i] < v[j] })
		}
		for _, a := range m.anims {
			v := byL[a.l]
			i := sort.Search(len(v), func(i int) bool { return v[i] > a.tick })
			if i < len(v) {
				nextAnimAfter[a] = v[i]
			}
		}
	}

	// ---- attacks ----
	type attack struct {
		start, hit, land uint32 // parse ticks; 0 = none
		startRaw         float64
		cp               float64
		l, tgt           *life
		ranged           bool
		speed            int32
		flags            int32
		dmg              *mLog
		landGT           int32 // landing in game ticks when it came from the target's damage time
	}
	var atks []*attack
	attackAt := func(a *attack, r *mLog) {
		r.used = true
		a.dmg = r
		a.land = r.tick
	}
	// the target's own record of taking damage (m_flLastDamageTime, exact server time) nearest the expected landing
	dmgNear := func(l *life, expect, lo, hi int32) (int32, bool) {
		if l == nil {
			return 0, false
		}
		best, bd, ok := int32(0), int32(1<<30), false
		consider := func(g int32) {
			if g < lo || g > hi {
				return
			}
			d := g - expect
			if d < 0 {
				d = -d
			}
			if d < bd {
				best, bd, ok = g, d, true
			}
		}
		// exact damage times first (heroes, and creeps hit by heroes); then health drops seen in a snapshot, which can
		// be up to 2 ticks late (the replay sends unit state 15 times a second)
		for _, v := range l.dmgTimes {
			consider(gtLog(v))
		}
		for _, v := range l.hpDrops {
			consider(gt(v))
		}
		return best, ok
	}
	meleeTarget := func(r *mLog, attacker *life) *life {
		if len(r.tgtC) == 1 {
			return r.tgtC[0].l
		}
		for _, b := range m.blood[r.tick] {
			if hasCand(r.tgtC, b) {
				return b
			}
		}
		if len(r.tgtC) == 0 {
			return nil
		}
		ax, ay := posIn(r.attC, attacker)
		return near2(r.tgtC, ax, ay, nil)
	}
	for _, an := range m.anims {
		if an.cast || an.gesture {
			continue
		}
		a := &attack{start: an.tick, startRaw: an.raw, cp: an.cp, l: an.l}
		h := an.tick + uint32(math.Round(an.cp*ticksPerSec))
		a.hit = h
		// ranged: the attack projectile from this unit launched between the start and a little after the cast point
		var first *mProj
		for _, pr := range projBySrc[an.l] {
			if pr.tick > h+4 {
				break
			}
			if pr.tick >= an.tick && !pr.used {
				first = pr
				pr.used = true // further projectiles of the same attack (split shot, flak) become their own rows below
				break
			}
		}
		if first != nil {
			a.ranged, a.speed, a.tgt, a.hit = true, first.speed, first.tgt, first.tick
			if r := findDmg(an.l.name, first.tick, first.tick+150, func(r *mLog) bool { return a.tgt != nil && hasCand(r.tgtC, a.tgt) && hasCand(r.attC, an.l) }); r != nil {
				attackAt(a, r)
			}
		} else {
			a.ranged = an.l.ranged == 2 || an.l.ranged == 0 && an.l.shotProj
			if !a.ranged {
				if r := findDmg(an.l.name, h-min32(h, 4), h+6, func(r *mLog) bool { return hasCand(r.attC, an.l) }); r != nil {
					attackAt(a, r)
					a.tgt = meleeTarget(r, an.l)
				}
			}
		}
		// no combat-log row (the log leaves out creep-vs-creep and tower-vs-creep damage): take the landing from the
		// target's own damage time, and for melee the target from the blood impact at the hit
		if a.land == 0 && a.cp >= 0 {
			s0 := gt(an.raw)
			if a.ranged && first != nil && a.tgt != nil && first.speed > 0 && first.dist >= 0 {
				l0 := s0 + int32(first.tick-an.tick)
				// centre-to-centre flight time; real hits land a few ticks earlier (hull radius, launch attachment)
				e := l0 + int32(math.Round(first.dist/float64(first.speed)*ticksPerSec))
				if g, ok := dmgNear(a.tgt, e, maxI32(l0+1, e-12), e+6); ok {
					a.landGT, a.flags = g, a.flags|16
				}
			} else if !a.ranged {
				var tgt *life
				bd := 450.0
				for t := h - min32(h, 2); t <= h+2; t++ {
					for _, b := range m.bloodPos[t] {
						if b.l.team != an.l.team && b.l != an.l {
							if d := math.Hypot(b.x-an.x, b.y-an.y); d < bd {
								bd, tgt = d, b.l
							}
						}
					}
				}
				if tgt != nil {
					e := s0 + int32(math.Round(an.cp*ticksPerSec))
					a.tgt = tgt
					if g, ok := dmgNear(tgt, e, e-2, e+3); ok {
						a.landGT = g
					} else {
						a.landGT = e
					}
					a.flags |= 16
				}
			}
		}
		if a.land == 0 && a.flags&16 == 0 {
			if nx, ok := nextAnimAfter[an]; ok && nx < a.hit {
				a.flags |= 1 // cancelled before the hit
			}
		}
		atks = append(atks, a)
	}
	// attack projectiles no animation explains (extra projectiles, attack modifiers, gesture-only attacks)
	gestureAt := map[*life]map[uint32]bool{}
	for _, an := range m.anims {
		if an.gesture {
			if gestureAt[an.l] == nil {
				gestureAt[an.l] = map[uint32]bool{}
			}
			gestureAt[an.l][an.tick] = true
		}
	}
	for _, pr := range m.projs {
		if !pr.attack || pr.used {
			continue
		}
		a := &attack{start: pr.tick, startRaw: pr.raw, cp: -1, l: pr.src, tgt: pr.tgt, ranged: true, speed: pr.speed, hit: pr.tick, flags: 2}
		if gestureAt[pr.src][pr.tick] {
			a.flags |= 8
		}
		if r := findDmg(pr.src.name, pr.tick, pr.tick+150, func(r *mLog) bool { return a.tgt != nil && hasCand(r.tgtC, a.tgt) && hasCand(r.attC, pr.src) }); r != nil {
			attackAt(a, r)
		} else if a.tgt != nil && pr.speed > 0 && pr.dist >= 0 {
			l0 := gt(pr.raw)
			e := l0 + int32(math.Round(pr.dist/float64(pr.speed)*ticksPerSec))
			if g, ok := dmgNear(a.tgt, e, maxI32(l0+1, e-12), e+6); ok {
				a.landGT, a.flags = g, a.flags|16
			}
		}
		atks = append(atks, a)
	}
	sort.SliceStable(atks, func(i, j int) bool { return atks[i].start < atks[j].start })
	atkIdx := map[*attack]int{}
	A := map[string][]int32{"t": {}, "unit": {}, "target": {}, "hit": {}, "land": {}, "ranged": {}, "speed": {}, "flags": {}}
	for _, a := range atks {
		t0 := gt(a.startRaw)
		if !inGame(t0) {
			continue
		}
		atkIdx[a] = len(A["t"])
		st.Attacks++
		switch {
		case a.flags&2 != 0:
			st.AttacksProjOnly++
			if a.flags&8 != 0 {
				st.AttacksGesture++
			}
		default:
			st.AttacksAnim++
		}
		hit, land := int32(-1), int32(-1)
		if a.cp >= 0 {
			hit = int32(a.hit) - int32(a.start)
		}
		if a.land != 0 {
			land = gtLog(a.dmg.ts) - t0
			if land < 0 {
				land = 0
			}
			st.AttacksLanded++
			a.dmg.attack = atkIdx[a]
			a.dmg.src, a.dmg.dst = a.l, a.tgt
		} else if a.flags&16 != 0 {
			land = a.landGT - t0
			if land < 0 {
				land = 0
			}
			st.AttacksLanded++
			st.AttacksLandedNoLog++
		} else if a.flags&1 != 0 {
			st.AttacksCancelled++
		} else {
			st.AttacksNoHit++
		}
		rg := int32(0)
		if a.ranged {
			rg = 1
		}
		A["t"] = append(A["t"], t0)
		A["unit"] = append(A["unit"], ref(a.l))
		A["target"] = append(A["target"], ref(a.tgt))
		A["hit"] = append(A["hit"], hit)
		A["land"] = append(A["land"], land)
		A["ranged"] = append(A["ranged"], rg)
		A["speed"] = append(A["speed"], a.speed)
		A["flags"] = append(A["flags"], a.flags)
	}

	// ---- damage ----
	D := map[string][]int32{"t": {}, "src": {}, "dst": {}, "what": {}, "value": {}, "hp": {}, "attack": {}, "exact": {}}
	pickAtt := func(r *mLog) *life {
		if r.src != nil {
			return r.src
		}
		if len(r.attC) == 1 {
			return r.attC[0].l
		}
		if len(r.attC) > 1 && len(r.tgtC) > 0 {
			return near2(r.attC, r.tgtC[0].x, r.tgtC[0].y, nil)
		}
		return nil
	}
	for _, r := range m.logs {
		if r.typ != dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DAMAGE {
			continue
		}
		t := gtLog(r.ts)
		if !inGame(t) {
			continue
		}
		st.Damage++
		src := pickAtt(r)
		dst, exact := r.dst, int32(1)
		if r.attack < 0 || dst == nil {
			switch {
			case len(r.tgtC) == 1:
				dst = r.tgtC[0].l
			case len(r.tgtC) > 1:
				dst, exact = nil, 0
				for _, b := range m.blood[r.tick] {
					if hasCand(r.tgtC, b) {
						dst, exact = b, 1
						break
					}
				}
				if dst == nil && src != nil {
					sx, sy := posIn(r.attC, src)
					dst = near2(r.tgtC, sx, sy, nil)
				}
			}
		}
		if exact == 1 && dst != nil {
			st.DamageDstExact++
		} else if dst != nil {
			st.DamageDstNearest++
		}
		if r.inf == "" && (strings.HasPrefix(r.att, "npc_dota_hero_") && !r.attIll) {
			st.AutoHits++
			if r.attack >= 0 {
				st.AutoHitsLinked++
			}
		}
		D["t"] = append(D["t"], t)
		D["src"] = append(D["src"], ref(src))
		D["dst"] = append(D["dst"], ref(dst))
		D["what"] = append(D["what"], nm(r.inf))
		D["value"] = append(D["value"], r.value)
		D["hp"] = append(D["hp"], r.hp)
		D["attack"] = append(D["attack"], int32(r.attack))
		D["exact"] = append(D["exact"], exact)
	}

	// ---- deaths ----
	// the hit that killed: the last damage row on that target name from that attacker in the same tick
	type key struct {
		t      uint32
		att, n string
	}
	lastHit := map[key]*mLog{}
	for _, r := range m.logs {
		if r.typ == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DAMAGE {
			lastHit[key{r.tick, r.att, r.tgt}] = r
		}
	}
	group := map[key]int{} // (tick, name) -> distinct killers
	killers := map[key]map[string]bool{}
	for _, r := range m.logs {
		if r.typ == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DEATH {
			k := key{r.tick, "", r.tgt}
			if killers[k] == nil {
				killers[k] = map[string]bool{}
			}
			killers[k][r.att] = true
			group[k] = len(killers[k])
		}
	}
	claimed := map[*life]bool{}
	X := map[string][]int32{"t": {}, "unit": {}, "killer": {}, "killer_name": {}, "kind": {}, "credit": {}, "tie": {}}
	slotByName := map[string]int32{}
	for _, l := range m.lives {
		if s := heroSlot(l.idx); s >= 0 && !l.illusion {
			slotByName[l.name] = int32(s)
		}
	}
	creditSlot := func(n string) int32 {
		if s, ok := slotByName[n]; ok {
			return s
		}
		return -1
	}
	ties := []string{"one", "attack", "blood", "projectile", "same-killer", "nearest", "none"}
	for _, r := range m.logs {
		if r.typ != dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DEATH {
			continue
		}
		t := gtLog(r.ts)
		if !inGame(t) {
			continue
		}
		st.Deaths++
		var died []cand
		for _, c := range r.tgtC {
			isHero := strings.HasPrefix(c.l.class, "CDOTA_Unit_Hero_")
			if claimed[c.l] {
				continue
			}
			if isHero || c.l.died != 0 && absDiff(c.l.died, r.tick) <= 2 {
				died = append(died, c)
			}
		}
		killer := pickAtt(r)
		var victim *life
		tie := 6
		switch {
		case len(died) == 1:
			victim, tie = died[0].l, 0
		case len(died) > 1:
			// 1. the killing blow is a resolved attack on one of them
			if h := lastHit[key{r.tick, r.att, r.tgt}]; h != nil && h.dst != nil && h.attack >= 0 && hasCand(died, h.dst) {
				victim, tie = h.dst, 1
			}
			// 2. the killer's last attack projectile went to one of them
			if victim == nil && killer != nil {
				ps := projBySrc[killer]
				for i := len(ps) - 1; i >= 0; i-- {
					pr := ps[i]
					if pr.tick > r.tick {
						continue
					}
					if r.tick-pr.tick > 150 {
						break
					}
					if pr.tgt != nil && hasCand(died, pr.tgt) {
						victim, tie = pr.tgt, 3
					}
					break
				}
			}
			// 3. exactly one of them shows a blood impact (a melee hit) at the death
			if victim == nil && (killer == nil || killer.ranged != 2) {
				var hit []*life
				for t := r.tick - min32(r.tick, 2); t <= r.tick; t++ {
					for _, b := range m.blood[t] {
						if hasCand(died, b) {
							hit = append(hit, b)
						}
					}
				}
				if len(hit) == 1 {
					victim, tie = hit[0], 2
				}
			}
			// 4. several same-name creeps killed in this tick, all by the same killer: which row gets which creep
			// does not change who killed what
			if victim == nil && group[key{r.tick, "", r.tgt}] == 1 {
				victim, tie = died[0].l, 4
			}
			if victim == nil {
				kx, ky := 0.0, 0.0
				if killer != nil {
					kx, ky = posIn(r.attC, killer)
				}
				victim, tie = near2(died, kx, ky, nil), 5
			}
		}
		if victim != nil && !strings.HasPrefix(victim.class, "CDOTA_Unit_Hero_") {
			claimed[victim] = true
		}
		kind := int32(0)
		credit := ""
		switch {
		case strings.HasPrefix(r.att, "npc_dota_hero_") && !r.attIll:
			credit = r.att
		case strings.HasPrefix(r.srcName, "npc_dota_hero_"):
			credit = r.srcName // a summon's or illusion's kill is credited to its hero
		}
		killerHero := credit != ""
		vk := -1
		if victim != nil {
			vk = kindOf(victim, heroSlot)
		}
		creep := isCreepKind(vk) || victim == nil && (strings.Contains(r.tgt, "creep") || strings.Contains(r.tgt, "neutral"))
		laneOrNeutral := vk == kLane || vk == kSiege || vk == kNeutral || victim == nil && creep
		if killerHero && creep && (r.attTeam != r.tgtTeam || laneOrNeutral) {
			if r.attTeam != r.tgtTeam {
				kind = 1
				st.LastHits++
			} else {
				kind = 2
				st.Denies++
			}
			if tie <= 4 {
				st.LHTied++
			}
			st.LHTieMethods[ties[tie]]++
		}
		if creep && len(died) > 1 && group[key{r.tick, "", r.tgt}] > 1 {
			st.MultiKiller++
			if tie >= 1 && tie <= 3 {
				st.MultiKillerResolved++
			}
		}
		if creep {
			st.CreepDeaths++
			st.TieMethods[ties[tie]]++
		}
		X["t"] = append(X["t"], t)
		X["unit"] = append(X["unit"], ref(victim))
		X["killer"] = append(X["killer"], ref(killer))
		X["killer_name"] = append(X["killer_name"], nm(r.att))
		X["kind"] = append(X["kind"], kind)
		X["credit"] = append(X["credit"], creditSlot(credit))
		X["tie"] = append(X["tie"], int32(tie))
	}
	for s := 0; s < len(lhFinal); s++ {
		st.LHScoreboard += int(lhFinal[s])
		st.DNScoreboard += int(dnFinal[s])
	}

	// ---- casts ----
	phaseBy := map[string][]*mPhase{}
	for _, ph := range m.phases {
		if ph.owner != nil {
			phaseBy[ph.owner.name+"|"+ph.ability] = append(phaseBy[ph.owner.name+"|"+ph.ability], ph)
		}
	}
	type castRow struct {
		start   uint32
		raw     float64
		castT   int32 // game tick of the cast (log), or no value
		hasCast bool
		l       *life
		ability string
		item    bool
		phase   bool
		tgt     *life
	}
	var casts []*castRow
	for _, r := range m.logs {
		if r.typ != dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ABILITY && r.typ != dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ITEM {
			continue
		}
		ab := strings.TrimPrefix(r.inf, "item_")
		c := &castRow{castT: gtLog(r.ts), hasCast: true, ability: ab, item: r.typ == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ITEM}
		var ph *mPhase
		for _, cand := range phaseBy[r.att+"|"+ab] {
			if !cand.used && cand.tick <= r.tick && r.tick-cand.tick <= 90 && (cand.owner.illusion == r.attIll) {
				ph = cand
			}
		}
		if ph != nil {
			ph.used = true
			c.start, c.raw, c.l, c.phase = ph.tick, ph.raw, ph.owner, true
		} else {
			c.start, c.l = r.tick, pickAtt(r)
			c.raw = math.NaN()
		}
		if len(r.tgtC) == 1 && r.tgt != r.att {
			c.tgt = r.tgtC[0].l
		}
		casts = append(casts, c)
	}
	for _, ph := range m.phases {
		if !ph.used && ph.owner != nil {
			casts = append(casts, &castRow{start: ph.tick, raw: ph.raw, l: ph.owner, ability: ph.ability, item: ph.item, phase: true})
		}
	}
	for _, ph := range m.phases {
		st.PhaseStarts++
		if ph.owner == nil {
			st.PhaseNoOwner++
		}
	}
	castAnim := map[*life][]*mAnim{}
	for _, an := range m.anims {
		if an.cast {
			castAnim[an.l] = append(castAnim[an.l], an)
		}
	}
	sort.SliceStable(casts, func(i, j int) bool { return casts[i].start < casts[j].start })
	C := map[string][]int32{"t": {}, "cast": {}, "unit": {}, "ability": {}, "slot": {}, "x": {}, "y": {}, "target": {}, "flags": {}}
	for _, c := range casts {
		var t0 int32
		if c.phase {
			t0 = gt(c.raw)
		} else {
			t0 = c.castT
		}
		if !inGame(t0) || c.l == nil {
			continue
		}
		st.Casts++
		flags := int32(0)
		if c.item {
			flags |= 1
		}
		cast := int32(-1)
		if c.hasCast {
			cast = c.castT - t0
			if cast < 0 {
				cast = 0
			}
			if c.phase {
				st.CastsWithPhase++
			} else {
				flags |= 2
				st.CastsInstant++
			}
		} else {
			st.CastsCancelled++
		}
		slot := int32(-1)
		for _, an := range castAnim[c.l] {
			if absDiff(an.tick, c.start) <= 2 {
				slot = an.act - actCast1 + 1
				break
			}
		}
		if slot > 0 {
			st.CastsSlot++
		}
		var x, y int32
		tgt := c.tgt
		os := m.orders[c.l.idx]
		for i := len(os) - 1; i >= 0; i-- {
			o := os[i]
			if o.tick > c.start+2 {
				continue
			}
			if c.start-o.tick > 10*ticksPerSec {
				break
			}
			if o.ability == c.ability {
				x, y = int32(math.Round(o.x)), int32(math.Round(o.y))
				if o.ground {
					flags |= 4
				} else if o.tgt != nil {
					tgt = o.tgt
				}
				st.CastsAim++
				break
			}
		}
		C["t"] = append(C["t"], t0)
		C["cast"] = append(C["cast"], cast)
		C["unit"] = append(C["unit"], ref(c.l))
		C["ability"] = append(C["ability"], nm(c.ability))
		C["slot"] = append(C["slot"], slot)
		C["x"] = append(C["x"], x)
		C["y"] = append(C["y"], y)
		C["target"] = append(C["target"], ref(tgt))
		C["flags"] = append(C["flags"], flags)
	}

	// ---- unit table ----
	U := map[string][]int32{"kind": {}, "name": {}, "team": {}, "slot": {}, "track": {}, "ent": {}, "born": {}, "died": {}}
	for _, l := range units {
		U["kind"] = append(U["kind"], int32(kindOf(l, heroSlot)))
		U["name"] = append(U["name"], nm(l.name))
		U["team"] = append(U["team"], int32(l.team))
		U["slot"] = append(U["slot"], int32(heroSlot(l.idx)))
		if l.illusion {
			U["slot"][len(U["slot"])-1] = -1
		}
		U["track"] = append(U["track"], int32(l.track))
		U["ent"] = append(U["ent"], l.idx)
		U["born"] = append(U["born"], gt(l.bornRaw))
		d := int32(-1)
		if l.died != 0 {
			d = gt(l.diedRaw)
		}
		U["died"] = append(U["died"], d)
	}
	for _, k := range []string{"t"} {
		A[k], D[k], X[k], C[k] = delta(A[k]), delta(D[k]), delta(X[k]), delta(C[k])
	}
	out := map[string]interface{}{
		"v":       1,
		"note":    "times in game ticks (30 per second, 0 = horn); every \"t\" column is delta-encoded; unit columns index units",
		"kinds":   []string{"hero", "illusion", "lane_creep", "siege_creep", "neutral", "summon", "building", "courier", "roshan_tormentor", "ward", "other"},
		"names":   names,
		"units":   U,
		"attacks": map[string]interface{}{"cols": A, "note": "hit = ticks from start to the hit (melee) or launch (ranged), -1 unknown; land = ticks from start to the damage, -1 none; flags 1 cancelled, 2 projectile without an attack animation, 8 gesture attack, 16 landing from the target's own damage time (no combat-log row, e.g. creep vs creep)"},
		"damage":  map[string]interface{}{"cols": D, "note": "what = ability/item name, -1 a plain attack; attack = attacks row, -1 none; exact 0 = target picked by nearest of several same-name units"},
		"deaths":  map[string]interface{}{"cols": X, "note": "kind 1 last hit, 2 deny, 0 other; credit = hero slot credited (a summon's or illusion's kill goes to its hero); tie: " + strings.Join(ties, ",") + " (0..6)"},
		"casts":   map[string]interface{}{"cols": C, "note": "cast = ticks from start to the cast point, -1 cancelled; slot 1..6 from the cast animation, -1 unknown; flags 1 item, 2 instant (no cast phase), 4 aimed at the ground"},
	}
	return out, st
}

func absDiff(a, b uint32) uint32 {
	if a > b {
		return a - b
	}
	return b - a
}

func maxI32(a, b int32) int32 {
	if a > b {
		return a
	}
	return b
}

func min32(a, b uint32) uint32 {
	if a < b {
		return a
	}
	return b
}

func handle2idx(h uint64) int32 { return int32(h & 0x3fff) }
