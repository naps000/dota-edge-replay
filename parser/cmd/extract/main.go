// extract: parse a Dota 2 Source 2 replay (.dem) with dotabuff/manta into a compact,
// columnar per-match JSON used by the DOTA EDGE replay viewer.
//
// Usage: extract -in replay.dem -out match.json [-match ID] [-patch 7.42] [-focus-steam STEAMID64]
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"math/bits"
	"os"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

const (
	ticksPerSec   = 30
	nullHandle    = 16777215
	creepEvery    = 60 // ticks (2 s)
	schemaVersion = 3
	posQuant      = 8 // creep positions are stored in units of 8 world units
)

// ---------- helpers ----------

func num(e *manta.Entity, k string) float64 {
	v := e.Get(k)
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
	case nil:
		return math.NaN()
	}
	var f float64
	if _, err := fmt.Sscan(fmt.Sprint(v), &f); err == nil {
		return f
	}
	return math.NaN()
}

func worldXY(e *manta.Entity) (float64, float64, bool) {
	cx, cy := num(e, "CBodyComponent.m_cellX"), num(e, "CBodyComponent.m_cellY")
	vx, vy := num(e, "CBodyComponent.m_vecX"), num(e, "CBodyComponent.m_vecY")
	if math.IsNaN(cx) || math.IsNaN(cy) || math.IsNaN(vx) || math.IsNaN(vy) {
		return 0, 0, false
	}
	return cx*128 + vx - 16384, cy*128 + vy - 16384, true
}

// handles are networked as uint32 or uint64 depending on field
func handleOf(e *manta.Entity, k string) uint64 {
	v := num(e, k)
	if math.IsNaN(v) || v < 0 {
		return nullHandle
	}
	return uint64(v)
}

func r1(v float64) float64 { return math.Round(v*10) / 10 }

// delta encodes a series in place of absolute values: [a0, a1-a0, a2-a1, ...].
// Slowly changing series (positions, gold, XP) become runs of small numbers that gzip well.
func delta(a []int32) []int32 {
	o := make([]int32, len(a))
	var prev int32
	for i, v := range a {
		o[i] = v - prev
		prev = v
	}
	return o
}

// creepTrack is one creep's life as contiguous samples: positions (quantised) and hp%.
type creepTrack struct {
	typ, team, start int
	x, y, hp         []int32
}

// Orb casts fire thousands of combat-log rows per Invoker game and carry no information.
var noiseAbilities = map[string]bool{"invoker_quas": true, "invoker_wex": true, "invoker_exort": true}

// ---------- output types ----------

type Hero struct {
	Slot     int    `json:"slot"`
	Name     string `json:"name"`
	Team     int    `json:"team"`
	PlayerID int32  `json:"player_id"`
	steamID  uint64
	entIdx   int32
	dataIdx  int // index into team data vector
}

// Columnar per-hero series aligned to frames.t
type HeroSeries struct {
	X, Y, HP, MaxHP, Mana, MaxMana, Level, Alive, NetWorth, Gold, XP, LH, DN, Yaw []int32
}

type StaticEnt struct {
	Kind     string   `json:"kind"`
	Name     string   `json:"name"`
	Team     int      `json:"team"`
	X        float64  `json:"x"`
	Y        float64  `json:"y"`
	DeathT   *float64 `json:"death_t,omitempty"`
	entIdx   int32
	rawDeath float64
}

type Ward struct {
	Type       string   `json:"type"` // obs | sentry
	Team       int      `json:"team"`
	X          float64  `json:"x"`
	Y          float64  `json:"y"`
	T0         float64  `json:"t0"`
	T1         *float64 `json:"t1"` // removal time (expired or killed); null if alive at end
	Killed     bool     `json:"killed"`
	Owner      int      `json:"owner"` // hero slot or -1
	raw0, raw1 float64
	entIdx     int32
}

type Event struct {
	T      float64 `json:"t"`
	Type   string  `json:"type"`
	Hero   int     `json:"hero"`           // primary hero slot (killer/caster/buyer/picker), -1 none
	Target int     `json:"target"`         // victim/target hero slot, -1 none
	Name   string  `json:"name,omitempty"` // item/ability/building/unit
	Team   int     `json:"team,omitempty"` // team credited
	X      float64 `json:"x,omitempty"`
	Y      float64 `json:"y,omitempty"`
	Extra  string  `json:"extra,omitempty"`
	T1     float64 `json:"t1,omitempty"` // interval events (invisibility): when it ended
	raw    float64
	useRaw bool
	t1Set  bool
}

// A cast order as the players' clients sent it: which ability, and where or at whom it was aimed.
type castOrder struct {
	tick    uint32
	ability string
	x, y    float64
	ground  bool // aimed at a point on the ground, not at a unit
}

// Modifiers that hide a hero but that the combat log does not flag as invisibility.
var alsoInvisible = map[string]bool{"modifier_item_glimmer_cape_fade": true}

type InvChange struct {
	T     float64  `json:"t"`
	Items []string `json:"items"` // slots 0-5 main, 6-8 backpack, 9 = TP slot, 10 = neutral, 11 = neutral enchant
}

func main() {
	in := flag.String("in", "", "replay .dem")
	out := flag.String("out", "", "output json")
	matchID := flag.String("match", "", "match id")
	patch := flag.String("patch", "", "patch name, e.g. 7.42")
	focus := flag.String("focus-steam", "", "steam id64 of the focus player (stored only as a slot index)")
	heroEveryF := flag.Int("hero-every", 30, "hero sample interval in ticks (30 = 1 Hz, 10 = 3 Hz)")
	facing := flag.Bool("facing", false, "also store each hero's facing (yaw, whole degrees) per sample")
	motionF := flag.Bool("motion", false, "add the \"motion\" block: real attacks, damage, deaths and casts with exact game time (motion.go)")
	motionStatsF := flag.String("motion-stats", "", "with -motion, also write match rates and counts as JSON to this file")
	motionNearF := flag.Float64("motion-near", 0, "with -motion: drop attacks between two non-hero units with no hero within this many units (0 keeps all)")
	motionTuneF := flag.String("motion-tune", "", "with -motion (development): heroGrid,creepGrid,heroTol,creepTol,yawTol,creepYawTol,creepQ")
	motionFullDmgF := flag.Bool("motion-full-damage", false, "with -motion: keep plain attack hits as full damage rows (step-2 layout)")
	flag.Parse()
	heroEvery := uint32(*heroEveryF)
	f, err := os.Open(*in)
	if err != nil {
		log.Fatal(err)
	}
	p, err := manta.NewStreamParser(f)
	if err != nil {
		log.Fatal(err)
	}

	var (
		heroes      []*Hero
		heroByName  = map[string]*Hero{}
		heroByEnt   = map[int32]*Hero{}
		gr, pr      *manta.Entity
		dataTeam    = map[int]*manta.Entity{} // 2 radiant, 3 dire
		gameStart   float64
		gameEnd     float64
		offsets     []float64
		frameRaw    []float64
		frameTick   []uint32
		series      []*HeroSeries
		tracks      []*creepTrack
		openTrack   = map[int32]*creepTrack{} // entity index -> track being extended
		lastXY      = map[int][2]float64{}    // hero slot -> last known position
		lastYaw     = map[int]float64{}       // hero slot -> last known facing (degrees)
		killSeries  = map[int][]int32{}       // hero slot -> scoreboard kills at every hero sample
		lastOrder   = map[int]*castOrder{}    // hero slot -> the last cast order it was given
		openInvis   = map[string]*Event{}     // "slot|modifier" -> invisibility interval still running
		treeState   = map[int]uint64{}        // word index -> standing-tree bits
		treeTick    uint32
		creepRaw    []float64
		unitTypes   []string
		unitTypeIdx = map[string]int{}
		creeps      = map[int32]*manta.Entity{}
		statics     []*StaticEnt
		staticByIdx = map[int32]*StaticEnt{}
		wards       = map[int32]*Ward{}
		wardList    []*Ward
		events      []*Event
		inv         = map[int][]InvChange{}
		invRaw      = map[int][]float64{}
		lastInv     = map[int]string{}
		nextHero    uint32
		nextCreep   uint32
		bounds      = map[string][]float64{}
		focusSlot   = -1
	)

	paused := func() bool {
		if gr == nil {
			return false
		}
		b, _ := gr.GetBool("m_pGameRules.m_bGamePaused")
		return b
	}
	pausedTicks := func() float64 {
		if gr == nil {
			return 0
		}
		v := num(gr, "m_pGameRules.m_nTotalPausedTicks")
		if math.IsNaN(v) {
			return 0
		}
		return v
	}
	rawTime := func() float64 { return (float64(p.Tick) - pausedTicks()) / ticksPerSec }
	unitName := func(e *manta.Entity) string {
		i := num(e, "m_iUnitNameStringTableIndex")
		if !math.IsNaN(i) && i >= 0 {
			if s, ok := p.LookupStringByIndex("UnitNames", int32(i)); ok {
				return s
			}
		}
		i = num(e, "m_pEntity.m_nameStringTableIndex")
		if !math.IsNaN(i) && i >= 0 {
			s, _ := p.LookupStringByIndex("EntityNames", int32(i))
			return s
		}
		return ""
	}
	entName := func(e *manta.Entity) string {
		i := num(e, "m_pEntity.m_nameStringTableIndex")
		if math.IsNaN(i) || i < 0 {
			return ""
		}
		s, _ := p.LookupStringByIndex("EntityNames", int32(i))
		return s
	}
	typeIdx := func(n string) int {
		if i, ok := unitTypeIdx[n]; ok {
			return i
		}
		unitTypeIdx[n] = len(unitTypes)
		unitTypes = append(unitTypes, n)
		return unitTypeIdx[n]
	}
	clName := func(i uint32) string { s, _ := p.LookupStringByIndex("CombatLogNames", int32(i)); return s }
	var mo *motion
	if *motionF {
		mo = newMotion(p, rawTime, unitName, entName)
		mo.nearR, mo.fullDamage = *motionNearF, *motionFullDmgF
		if *motionTuneF != "" {
			setTune(*motionTuneF)
		}
	}
	slotOf := func(name string) int {
		if h, ok := heroByName[name]; ok {
			return h.Slot
		}
		return -1
	}
	// Chat events and combat-log assist lists use compact player ids (0..9), while
	// entities in current replays carry m_iPlayerID = 2*compact (0,2,..,18).
	slotByPlayerID := func(id int32) int {
		doubled := true
		for _, h := range heroes {
			if h.PlayerID%2 != 0 || h.PlayerID > 18 {
				doubled = false
			}
		}
		want := id
		if doubled {
			want = id * 2
		}
		for _, h := range heroes {
			if h.PlayerID == want {
				return h.Slot
			}
		}
		return -1
	}
	addEvent := func(e *Event) { events = append(events, e) }
	// index of a hero's row in the player resource: the compact player id (0..9)
	prIndex := func(h *Hero) int32 {
		for _, o := range heroes {
			if o.PlayerID%2 != 0 || o.PlayerID > 18 {
				return h.PlayerID
			}
		}
		return h.PlayerID / 2
	}

	resolveHeroes := func() {
		if pr == nil || len(heroes) == 10 {
			return
		}
		var hs []*Hero
		for i := 0; i < 24; i++ {
			h, ok := pr.GetUint64(fmt.Sprintf("m_vecPlayerTeamData.%04d.m_hSelectedHero", i))
			if !ok || h == nullHandle || h == 0 {
				continue
			}
			he := p.FindEntityByHandle(h)
			if he == nil {
				return
			}
			sid, _ := pr.GetUint64(fmt.Sprintf("m_vecPlayerData.%04d.m_iPlayerSteamID", i))
			hs = append(hs, &Hero{Name: entName(he), Team: int(num(he, "m_iTeamNum")), PlayerID: int32(num(he, "m_iPlayerID")), steamID: sid, entIdx: he.GetIndex(), dataIdx: -1})
		}
		if len(hs) != 10 {
			return
		}
		var ord []*Hero
		for _, t := range []int{2, 3} {
			for _, h := range hs {
				if h.Team == t {
					ord = append(ord, h)
				}
			}
		}
		if len(ord) != 10 {
			return
		}
		for i, h := range ord {
			h.Slot = i
			heroByName[h.Name] = h
			heroByEnt[h.entIdx] = h
			if *focus != "" && fmt.Sprint(h.steamID) == *focus {
				focusSlot = i
			}
		}
		heroes = ord
		for range heroes {
			series = append(series, &HeroSeries{})
		}
	}

	findData := func(h *Hero) (*manta.Entity, string) {
		d := dataTeam[h.Team]
		if d == nil {
			return nil, ""
		}
		if h.dataIdx < 0 {
			for i := 0; i < 5; i++ {
				if int32(num(d, fmt.Sprintf("m_vecDataTeam.%04d.m_nPlayerID", i))) == h.PlayerID {
					h.dataIdx = i
				}
			}
		}
		if h.dataIdx < 0 {
			return nil, ""
		}
		return d, fmt.Sprintf("m_vecDataTeam.%04d.", h.dataIdx)
	}

	itemName := func(handle uint64) string {
		if handle == nullHandle || handle == 0 {
			return ""
		}
		ie := p.FindEntityByHandle(handle)
		if ie == nil {
			return ""
		}
		return strings.TrimPrefix(entName(ie), "item_")
	}

	sampleHeroes := func() {
		frameRaw = append(frameRaw, rawTime())
		frameTick = append(frameTick, p.Tick)
		for i, h := range heroes {
			s := series[i]
			e := p.FindEntity(h.entIdx)
			var x, y, hp, mhp, mana, mmana, lvl, alive float64
			if e != nil {
				if px, py, ok := worldXY(e); ok && (px != 0 || py != 0) { // exact origin = hero hidden off the map
					lastXY[i] = [2]float64{px, py}
				}
				hp, mhp = num(e, "m_iHealth"), num(e, "m_iMaxHealth")
				mana, mmana = num(e, "m_flMana"), num(e, "m_flMaxMana")
				lvl = num(e, "m_iCurrentLevel")
				if a, ok := e.Get("CBodyComponent.m_angRotation").([]float32); ok && len(a) > 1 {
					lastYaw[i] = float64(a[1])
				}
				if num(e, "m_lifeState") == 0 {
					alive = 1
				}
			}
			x, y = lastXY[i][0], lastXY[i][1] // a missing sample keeps the previous position
			var nw, gold, xp, lh, dn float64
			if d, pre := findData(h); d != nil {
				nw = num(d, pre+"m_iNetWorth")
				gold = num(d, pre+"m_iReliableGold") + num(d, pre+"m_iUnreliableGold")
				xp = num(d, pre+"m_iTotalEarnedXP")
				lh = num(d, pre+"m_iLastHitCount")
				dn = num(d, pre+"m_iDenyCount")
			}
			z := func(v float64) int32 {
				if math.IsNaN(v) {
					return 0
				}
				return int32(math.Round(v))
			}
			s.X = append(s.X, z(x))
			s.Y = append(s.Y, z(y))
			s.HP = append(s.HP, z(hp))
			s.MaxHP = append(s.MaxHP, z(mhp))
			s.Mana = append(s.Mana, z(mana))
			s.MaxMana = append(s.MaxMana, z(mmana))
			s.Level = append(s.Level, z(lvl))
			s.Alive = append(s.Alive, z(alive))
			s.NetWorth = append(s.NetWorth, z(nw))
			s.Gold = append(s.Gold, z(gold))
			s.XP = append(s.XP, z(xp))
			s.LH = append(s.LH, z(lh))
			s.DN = append(s.DN, z(dn))
			s.Yaw = append(s.Yaw, z(lastYaw[i]))
			if pr != nil {
				killSeries[i] = append(killSeries[i], z(num(pr, fmt.Sprintf("m_vecPlayerTeamData.%04d.m_iKills", prIndex(h)))))
			} else {
				killSeries[i] = append(killSeries[i], 0)
			}
			// inventory
			if e != nil {
				items := make([]string, 12)
				for slot := 0; slot < 9; slot++ {
					items[slot] = itemName(handleOf(e, fmt.Sprintf("m_hItems.%04d", slot)))
				}
				for j, slot := range []int{15, 16, 17} {
					items[9+j] = itemName(handleOf(e, fmt.Sprintf("m_hItems.%04d", slot)))
				}
				key := strings.Join(items, ",")
				if key != lastInv[i] {
					lastInv[i] = key
					inv[i] = append(inv[i], InvChange{Items: items})
					invRaw[i] = append(invRaw[i], rawTime())
				}
			}
		}
	}

	sampleCreeps := func() {
		si := len(creepRaw)
		idxs := make([]int32, 0, len(creeps))
		for k := range creeps {
			idxs = append(idxs, k)
		}
		sort.Slice(idxs, func(a, b int) bool { return idxs[a] < idxs[b] }) // deterministic output
		for _, k := range idxs {
			e := creeps[k]
			x, y, ok := worldXY(e)
			if !ok || num(e, "m_lifeState") != 0 {
				delete(openTrack, k)
				continue
			}
			hp, mhp := num(e, "m_iHealth"), num(e, "m_iMaxHealth")
			pct := int32(100)
			if mhp > 0 {
				pct = int32(math.Round(100 * hp / mhp))
			}
			tr := openTrack[k]
			if tr == nil || tr.start+len(tr.x) != si {
				tr = &creepTrack{typ: typeIdx(unitName(e)), team: int(num(e, "m_iTeamNum")), start: si}
				openTrack[k] = tr
				tracks = append(tracks, tr)
				if mo != nil {
					mo.trackOf[len(tracks)-1] = mo.cur[k]
				}
			}
			tr.x = append(tr.x, int32(math.Round(x/posQuant)))
			tr.y = append(tr.y, int32(math.Round(y/posQuant)))
			tr.hp = append(tr.hp, pct)
		}
		creepRaw = append(creepRaw, rawTime())
	}

	staticKinds := map[string]string{
		"CDOTA_BaseNPC_Tower": "tower", "CDOTA_BaseNPC_Barracks": "barracks", "CDOTA_BaseNPC_Fort": "ancient",
		"CDOTA_Unit_Fountain": "fountain", "CDOTA_BaseNPC_Shop": "shop", "CDOTA_BaseNPC_Watch_Tower": "outpost",
		"CDOTA_NPC_Lantern": "watcher", "CDOTA_BaseNPC_LotusPool": "lotus_pool", "CDOTA_BaseNPC_XP_Fountain": "wisdom_shrine",
		"CDOTA_Unit_Twin_Gate": "twin_gate", "CDOTA_MinibossSpawner": "tormentor_spawner", "CDOTA_RoshanSpawner": "roshan_spawner",
		"CDOTA_NeutralSpawner": "neutral_camp", "CDOTA_BaseNPC_NeutralItemStash": "neutral_stash", "CInfoPlayerStartDota": "marker",
		"CDOTA_BaseNPC_Effigy_Statue": "effigy", "CDOTA_BaseNPC_Filler": "filler",
	}

	p.OnEntity(func(e *manta.Entity, op manta.EntityOp) error {
		cn := e.GetClassName()
		idx := e.GetIndex()
		if mo != nil {
			mo.onEntity(e, op)
		}
		switch {
		case cn == "CDOTAGamerulesProxy":
			gr = e
			if v := num(e, "m_pGameRules.m_flGameStartTime"); v > 0 {
				gameStart = v
			}
			if v := num(e, "m_pGameRules.m_flGameEndTime"); v > 0 {
				gameEnd = v
			}
		case cn == "CDOTA_PlayerResource":
			pr = e
		case cn == "CDOTA_DataSpectator":
			// World trees as the spectator sees them (each team has its own copy, limited by fog): one bit per tree,
			// 1 = standing. Checked once a second; a tree that falls or regrows becomes an
			// event carrying the game's own tree number (the map's tree list in that order turns it into a position).
			if p.Tick-treeTick >= ticksPerSec {
				treeTick = p.Tick
				for w := 0; w < 256; w++ {
					v, ok := e.Get(fmt.Sprintf("m_bWorldTreeState.%04d", w)).(uint64)
					if !ok {
						continue
					}
					old, seen := treeState[w]
					treeState[w] = v
					if diff := old ^ v; seen && diff != 0 && bits.OnesCount64(diff) <= 16 { // more at once is the map being set up
						for b := 0; b < 64; b++ {
							if diff&(1<<uint(b)) != 0 {
								typ := "tree_cut"
								if v&(1<<uint(b)) != 0 {
									typ = "tree_grow"
								}
								addEvent(&Event{Type: typ, Hero: -1, Target: -1, Name: fmt.Sprint(w*64 + b), raw: rawTime(), useRaw: true})
							}
						}
					}
				}
			}
		case cn == "CDOTA_DataRadiant":
			dataTeam[2] = e
		case cn == "CDOTA_DataDire":
			dataTeam[3] = e
		case cn == "CDOTACameraBounds" && op.Flag(manta.EntityOpCreated):
			if mn, ok := e.Get("m_vecBoundsMin").([]float32); ok && len(mn) >= 2 {
				bounds["camera_min"] = []float64{float64(mn[0]), float64(mn[1])}
			}
			if mx, ok := e.Get("m_vecBoundsMax").([]float32); ok && len(mx) >= 2 {
				bounds["camera_max"] = []float64{float64(mx[0]), float64(mx[1])}
			}
		case cn == "CDOTA_BaseNPC_Creep_Lane" || cn == "CDOTA_BaseNPC_Creep_Neutral" || cn == "CDOTA_BaseNPC_Creep_Siege" || cn == "CDOTA_Unit_Courier":
			// couriers ride along with the creeps (unit name npc_dota_courier, with their team), so viewers can show them
			if op.Flag(manta.EntityOpDeleted) {
				delete(creeps, idx)
				delete(openTrack, idx)
			} else {
				if op.Flag(manta.EntityOpCreated) {
					delete(openTrack, idx) // entity index reused by a new unit
				}
				creeps[idx] = e
			}
		case cn == "CDOTA_NPC_Observer_Ward" || cn == "CDOTA_NPC_Observer_Ward_TrueSight":
			w := wards[idx]
			if op.Flag(manta.EntityOpCreated) && w == nil {
				x, y, _ := worldXY(e)
				typ := "obs"
				if strings.HasSuffix(cn, "TrueSight") {
					typ = "sentry"
				}
				owner := -1
				if pid := num(e, "m_nPlayerOwnerID"); !math.IsNaN(pid) {
					for _, h := range heroes {
						if float64(h.PlayerID) == pid {
							owner = h.Slot
						}
					}
				}
				w = &Ward{Type: typ, Team: int(num(e, "m_iTeamNum")), X: math.Round(x), Y: math.Round(y), raw0: rawTime(), Owner: owner, entIdx: idx}
				wards[idx] = w
				wardList = append(wardList, w)
			}
			if w != nil {
				if num(e, "m_lifeState") != 0 || num(e, "m_iHealth") <= 0 {
					w.Killed = true
				}
				if op.Flag(manta.EntityOpDeleted) {
					w.raw1 = rawTime()
					delete(wards, idx)
				}
			}
		case cn == "CDOTA_Unit_Roshan" || cn == "CDOTA_Unit_Miniboss":
			// also sampled with creeps so the viewer shows Roshan moving between day/night pits
			if op.Flag(manta.EntityOpDeleted) {
				delete(creeps, idx)
				delete(openTrack, idx)
			} else {
				if op.Flag(manta.EntityOpCreated) {
					delete(openTrack, idx) // entity index reused by a new unit
				}
				creeps[idx] = e
			}
			if op.Flag(manta.EntityOpCreated) {
				x, y, _ := worldXY(e)
				n := "roshan"
				if cn == "CDOTA_Unit_Miniboss" {
					n = "tormentor"
				}
				addEvent(&Event{Type: n + "_spawn", Hero: -1, Target: -1, Name: n, Team: int(num(e, "m_iTeamNum")), X: math.Round(x), Y: math.Round(y), raw: rawTime(), useRaw: true})
			}
		}
		if kind, ok := staticKinds[cn]; ok {
			s := staticByIdx[idx]
			if s == nil && !op.Flag(manta.EntityOpDeleted) {
				x, y, ok := worldXY(e)
				if ok {
					n := entName(e)
					if n == "" || kind == "outpost" || kind == "watcher" || kind == "lotus_pool" || kind == "wisdom_shrine" || kind == "twin_gate" {
						if un := unitName(e); un != "" && n == "" {
							n = un
						}
					}
					s = &StaticEnt{Kind: kind, Name: n, Team: int(num(e, "m_iTeamNum")), X: math.Round(x), Y: math.Round(y), entIdx: idx}
					staticByIdx[idx] = s
					statics = append(statics, s)
				}
			}
			if s != nil && (kind == "tower" || kind == "barracks" || kind == "ancient") && s.rawDeath == 0 {
				if op.Flag(manta.EntityOpDeleted) || num(e, "m_lifeState") != 0 || num(e, "m_iHealth") <= 0 {
					s.rawDeath = rawTime()
				}
			}
		}
		if p.Tick >= nextHero {
			nextHero = p.Tick + heroEvery
			resolveHeroes()
			if len(heroes) == 10 && !paused() {
				sampleHeroes()
			}
		}
		if p.Tick >= nextCreep {
			nextCreep = p.Tick + creepEvery
			if len(heroes) == 10 && !paused() {
				sampleCreeps()
			}
		}
		return nil
	})

	p.Callbacks.OnCDOTAUserMsg_ChatEvent(func(m *dota.CDOTAUserMsg_ChatEvent) error {
		typ := ""
		switch m.GetType() {
		case dota.DOTA_CHAT_MESSAGE_CHAT_MESSAGE_AEGIS:
			typ = "aegis_pickup"
		case dota.DOTA_CHAT_MESSAGE_CHAT_MESSAGE_AEGIS_STOLEN:
			typ = "aegis_stolen"
		case dota.DOTA_CHAT_MESSAGE_CHAT_MESSAGE_DENIED_AEGIS:
			typ = "aegis_denied"
		default:
			return nil
		}
		ev := &Event{Type: typ, Hero: slotByPlayerID(m.GetPlayerid_1()), Target: -1, Name: "aegis", raw: rawTime(), useRaw: true}
		addEvent(ev)
		return nil
	})

	// Cast orders carry what the combat log leaves out: the point on the ground a spell or item was aimed at.
	p.Callbacks.OnCDOTAUserMsg_SpectatorPlayerUnitOrders(func(m *dota.CDOTAUserMsg_SpectatorPlayerUnitOrders) error {
		const castPosition, castTarget, castTargetTree = 5, 6, 7
		ot := m.GetOrderType()
		if ot != castPosition && ot != castTarget && ot != castTargetTree {
			return nil
		}
		ae := p.FindEntity(m.GetAbilityId())
		if ae == nil {
			return nil
		}
		o := &castOrder{tick: p.Tick, ability: strings.TrimPrefix(entName(ae), "item_"), ground: ot == castPosition}
		if pos := m.GetPosition(); pos != nil && ot == castPosition {
			o.x, o.y = float64(pos.GetX()), float64(pos.GetY())
		} else if te := p.FindEntity(m.GetTargetIndex()); te != nil {
			o.x, o.y, _ = worldXY(te)
		}
		for _, u := range m.GetUnits() {
			if h, ok := heroByEnt[u]; ok {
				lastOrder[h.Slot] = o
			}
		}
		return nil
	})
	p.Callbacks.OnCMsgDOTACombatLogEntry(func(m *dota.CMsgDOTACombatLogEntry) error {
		ts := float64(m.GetTimestamp())
		if ts > 0 && len(offsets) < 50 {
			offsets = append(offsets, ts-rawTime())
		}
		if mo != nil {
			mo.onLog(m, clName)
		}
		switch m.GetType() {
		case dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DEATH:
			victim, killer := clName(m.GetTargetName()), clName(m.GetAttackerName())
			if m.GetIsTargetHero() && !m.GetIsTargetIllusion() && strings.HasPrefix(victim, "npc_dota_hero_") {
				ks := slotOf(killer)
				if ks < 0 { // summon / illusion-less unit: credit the owning hero when the log names one
					ks = slotOf(clName(m.GetDamageSourceName()))
				}
				ev := &Event{T: ts, Type: "kill", Hero: ks, Target: slotOf(victim), Name: killer}
				if h, ok := heroByName[victim]; ok {
					if e := p.FindEntity(h.entIdx); e != nil {
						x, y, _ := worldXY(e)
						ev.X, ev.Y = math.Round(x), math.Round(y)
					}
					ev.Team = 5 - h.Team
				}
				if m.GetWillReincarnate() {
					ev.Extra = "reincarnated"
				}
				var as []string
				for _, a := range m.GetAssistPlayers() {
					if s := slotByPlayerID(a); s >= 0 {
						as = append(as, fmt.Sprint(s))
					}
				}
				if len(as) > 0 {
					ev.Extra = strings.TrimPrefix(ev.Extra+";assists="+strings.Join(as, ","), ";")
				}
				addEvent(ev)
			} else if victim == "npc_dota_roshan" {
				addEvent(&Event{T: ts, Type: "roshan_kill", Hero: slotOf(killer), Target: -1, Name: "roshan", Team: int(m.GetAttackerTeam())})
			} else if victim == "npc_dota_miniboss" {
				addEvent(&Event{T: ts, Type: "tormentor_kill", Hero: slotOf(killer), Target: -1, Name: "tormentor", Team: int(m.GetAttackerTeam())})
			} else if m.GetIsTargetBuilding() && (strings.Contains(victim, "tower") || strings.Contains(victim, "rax") || strings.Contains(victim, "fort")) {
				addEvent(&Event{T: ts, Type: "building_kill", Hero: slotOf(killer), Target: -1, Name: victim, Team: int(m.GetAttackerTeam()), Extra: killer})
			} else if strings.Contains(victim, "ward") && strings.HasPrefix(killer, "npc_dota_hero_") {
				addEvent(&Event{T: ts, Type: "deward", Hero: slotOf(killer), Target: -1, Name: victim})
			}
		case dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_PURCHASE:
			who := clName(m.GetTargetName())
			item := strings.TrimPrefix(clName(m.GetValue()), "item_")
			if s := slotOf(who); s >= 0 {
				addEvent(&Event{T: ts, Type: "purchase", Hero: s, Target: -1, Name: item})
			}
		case dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ABILITY, dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ITEM:
			if m.GetIsAttackerIllusion() {
				return nil
			}
			caster := clName(m.GetAttackerName())
			s := slotOf(caster)
			if s < 0 {
				return nil
			}
			if noiseAbilities[clName(m.GetInflictorName())] {
				return nil
			}
			typ := "ability"
			if m.GetType() == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_ITEM {
				typ = "item_use"
			}
			ev := &Event{T: ts, Type: typ, Hero: s, Target: slotOf(clName(m.GetTargetName())), Name: strings.TrimPrefix(clName(m.GetInflictorName()), "item_")}
			if lvl := m.GetAbilityLevel(); lvl > 0 && typ == "ability" {
				ev.Extra = fmt.Sprintf("lvl=%d", lvl)
			}
			// where it landed: the point of the matching cast order (given up to 10 s earlier: walking into range
			// and the cast animation come between the order and the cast), else the target hero's position
			if o := lastOrder[s]; o != nil && o.ability == ev.Name && p.Tick-o.tick <= 10*ticksPerSec && (o.x != 0 || o.y != 0) {
				ev.X, ev.Y = math.Round(o.x), math.Round(o.y)
				if o.ground {
					ev.Extra = strings.TrimPrefix(ev.Extra+";ground", ";")
				}
			} else if th, ok := heroByName[clName(m.GetTargetName())]; ok && th.Slot != s {
				if te := p.FindEntity(th.entIdx); te != nil {
					if x, y, ok := worldXY(te); ok {
						ev.X, ev.Y = math.Round(x), math.Round(y)
					}
				}
			}
			addEvent(ev)
		case dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_MODIFIER_ADD, dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_MODIFIER_REMOVE:
			// Invisibility as the game itself flags it (smoke, runes, items, abilities): one interval per hero and modifier.
			mod := clName(m.GetInflictorName())
			if !m.GetIsTargetHero() || m.GetIsTargetIllusion() || !(m.GetInvisibilityModifier() || alsoInvisible[mod]) {
				return nil
			}
			s := slotOf(clName(m.GetTargetName()))
			if s < 0 {
				return nil
			}
			key := fmt.Sprintf("%d|%s", s, mod)
			if m.GetType() == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_MODIFIER_ADD {
				if openInvis[key] == nil {
					ev := &Event{T: ts, Type: "invis", Hero: s, Target: -1, Name: strings.TrimPrefix(mod, "modifier_")}
					openInvis[key] = ev
					addEvent(ev)
				}
			} else if ev := openInvis[key]; ev != nil {
				ev.T1, ev.t1Set = ts, true
				delete(openInvis, key)
			}
		}
		return nil
	})

	if err := p.Start(); err != nil {
		log.Fatal(err)
	}
	if len(offsets) == 0 || len(heroes) != 10 {
		log.Fatalf("parse incomplete: offsets=%d heroes=%d", len(offsets), len(heroes))
	}
	sort.Float64s(offsets)
	off := offsets[len(offsets)/2]
	clock := func(raw float64) float64 { return r1(raw + off - gameStart) }
	endT := r1(gameEnd - gameStart)
	if gameEnd == 0 {
		endT = clock(frameRaw[len(frameRaw)-1])
	}
	keep := func(t float64) bool { return t >= -90 && t <= endT+3 }

	// frames
	var tArr []float64
	var keepIdx []int
	for i, raw := range frameRaw {
		t := clock(raw)
		if keep(t) {
			tArr = append(tArr, t)
			keepIdx = append(keepIdx, i)
		}
	}
	pickRaw := func(a []int32) []int32 {
		o := make([]int32, len(keepIdx))
		for j, i := range keepIdx {
			o[j] = a[i]
		}
		return o
	}
	pick := func(a []int32) []int32 { return delta(pickRaw(a)) }
	heroSeries := make([]map[string][]int32, 10)
	for i, s := range series {
		heroSeries[i] = map[string][]int32{
			"x": pick(s.X), "y": pick(s.Y), "hp": pick(s.HP), "max_hp": pick(s.MaxHP), "mana": pick(s.Mana), "max_mana": pick(s.MaxMana),
			"level": pick(s.Level), "alive": pick(s.Alive), "net_worth": pick(s.NetWorth), "gold": pick(s.Gold), "xp": pick(s.XP), "lh": pick(s.LH), "dn": pick(s.DN),
		}
		if *facing {
			heroSeries[i]["yaw"] = pick(s.Yaw)
		}
	}
	// creeps: keep the contiguous range of samples inside the game window, trim tracks to it
	var cT []float64
	lo, hi := -1, -1
	for i, raw := range creepRaw {
		if keep(clock(raw)) {
			if lo < 0 {
				lo = i
			}
			hi = i
			cT = append(cT, clock(raw))
		}
	}
	cTracks := [][]interface{}{}
	outTrack := map[int]int{} // internal track index -> index in the output (for the motion block)
	for ti, tr := range tracks {
		a, b := tr.start, tr.start+len(tr.x)-1
		if a < lo {
			a = lo
		}
		if b > hi {
			b = hi
		}
		if lo < 0 || a > b {
			continue
		}
		i0, i1 := a-tr.start, b-tr.start+1
		outTrack[ti] = len(cTracks)
		cTracks = append(cTracks, []interface{}{tr.typ, tr.team, a - lo, delta(tr.x[i0:i1]), delta(tr.y[i0:i1]), delta(tr.hp[i0:i1])})
	}
	// wards
	for _, w := range wardList {
		w.T0 = clock(w.raw0)
		if w.raw1 > 0 {
			t := clock(w.raw1)
			if t <= endT+1 {
				w.T1 = &t
			}
		}
	}
	// statics
	for _, s := range statics {
		if s.rawDeath > 0 {
			t := clock(s.rawDeath)
			if t <= endT+1 {
				s.DeathT = &t
			}
		}
	}
	// Kills the log gives to a tower, creep or neutral: the scoreboard still credits a hero when one earned it.
	// Find the enemy whose kill count went up without a kill of their own in the log around that moment.
	killsAt := func(slot int, raw float64) int32 {
		ks := killSeries[slot]
		i := sort.SearchFloat64s(frameRaw, raw)
		if i >= len(ks) {
			i = len(ks) - 1
		}
		if i < 0 {
			return 0
		}
		return ks[i]
	}
	for _, e := range events {
		if e.Type != "kill" || e.Hero >= 0 || e.Target < 0 || strings.Contains(e.Extra, "reincarnated") {
			continue
		}
		raw := e.T - off // combat-log time -> the replay's own clock
		for _, h := range heroes {
			if h.Team == heroes[e.Target].Team {
				continue
			}
			gained := killsAt(h.Slot, raw+1.5) - killsAt(h.Slot, raw-1.5)
			for _, o := range events { // minus the kills the log already gave this hero in the same window
				if o.Type == "kill" && o.Hero == h.Slot && math.Abs(o.T-e.T) <= 1.5 && !strings.Contains(o.Extra, "reincarnated") {
					gained--
				}
			}
			if gained > 0 {
				e.Hero = h.Slot
				e.Extra = strings.TrimPrefix(e.Extra+";credited", ";")
				break
			}
		}
	}
	// events -> game clock
	for _, e := range events {
		if e.useRaw {
			e.T = clock(e.raw)
		} else {
			e.T = r1(e.T - gameStart)
		}
		if e.Type == "invis" {
			if e.t1Set {
				e.T1 = r1(e.T1 - gameStart)
			} else {
				e.T1 = endT // still running when the game ended
			}
		}
	}
	sort.SliceStable(events, func(a, b int) bool { return events[a].T < events[b].T })
	// inventory
	invOut := make([][]InvChange, 10)
	for i := range heroes {
		for j, c := range inv[i] {
			c.T = clock(invRaw[i][j])
			if c.T <= endT+3 {
				invOut[i] = append(invOut[i], c)
			}
		}
	}
	// observed extents (all heroes + creeps) for bounds sanity
	minX, minY, maxX, maxY := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	ext := func(x, y float64) {
		minX, maxX, minY, maxY = math.Min(minX, x), math.Max(maxX, x), math.Min(minY, y), math.Max(maxY, y)
	}
	for _, s := range series {
		xs, ys := pickRaw(s.X), pickRaw(s.Y)
		for j := range xs {
			if xs[j] != 0 || ys[j] != 0 {
				ext(float64(xs[j]), float64(ys[j]))
			}
		}
	}
	for _, tr := range tracks {
		for j := range tr.x {
			ext(float64(tr.x[j]*posQuant), float64(tr.y[j]*posQuant))
		}
	}
	bounds["observed_min"] = []float64{minX, minY}
	bounds["observed_max"] = []float64{maxX, maxY}

	if wardList == nil {
		wardList = []*Ward{}
	}
	outObj := map[string]interface{}{
		"schema": schemaVersion,
		"meta": map[string]interface{}{
			"match_id": *matchID, "patch": *patch, "game_build": p.GameBuild, "parser": "github.com/dotabuff/manta v1.5.2",
			"tick_rate": ticksPerSec, "game_end_t": endT, "focus_slot": focusSlot, "bounds": bounds,
			"coord_formula": "world = cell*128 + vec - 16384",
			"time_note":     "t = game clock seconds (0 = horn); pauses not sampled",
			"creep_track":   "[unit_type_idx, team, first_sample, x[], y[], hp_pct[]]; x/y in units of 8, all arrays delta-encoded",
			"series_note":   "frames.heroes columns are delta-encoded",
			"inventory":     "slots 0-5 main, 6-8 backpack, 9 TP, 10 neutral, 11 neutral enchantment",
		},
		"heroes":    heroes,
		"frames":    map[string]interface{}{"t": tArr, "heroes": heroSeries},
		"creeps":    map[string]interface{}{"t": cT, "tracks": cTracks, "unit_types": unitTypes, "quant": posQuant},
		"static":    statics,
		"wards":     wardList,
		"events":    events,
		"inventory": invOut,
	}
	if mo != nil {
		gt := func(raw float64) int32 { return int32(math.Round((raw + off - gameStart) * ticksPerSec)) }
		gtLog := func(ts float64) int32 { return int32(math.Round((ts - gameStart) * ticksPerSec)) }
		heroSlot := func(idx int32) int {
			if h, ok := heroByEnt[idx]; ok {
				return h.Slot
			}
			return -1
		}
		lhF, dnF := make([]int32, len(series)), make([]int32, len(series))
		for i, s := range series {
			if n := len(s.LH); n > 0 {
				lhF[i], dnF[i] = s.LH[n-1], s.DN[n-1]
			}
		}
		blk, st := mo.build(gt, gtLog, heroSlot, outTrack, int32(math.Round(endT*ticksPerSec)), lhF, dnF)
		outObj["motion"] = blk
		if *motionStatsF != "" {
			if sf, err := os.Create(*motionStatsF); err == nil {
				json.NewEncoder(sf).Encode(st)
				sf.Close()
			}
		}
	}
	of, err := os.Create(*out)
	if err != nil {
		log.Fatal(err)
	}
	if err := json.NewEncoder(of).Encode(outObj); err != nil {
		log.Fatal(err)
	}
	of.Close()
	cnt := map[string]int{}
	for _, e := range events {
		cnt[e.Type]++
	}
	log.Printf("match=%s build=%d frames=%d creepTracks=%d unitTypes=%d wards=%d statics=%d events=%v focus=%d offset=%.3f end=%.1f",
		*matchID, p.GameBuild, len(tArr), len(cTracks), len(unitTypes), len(wardList), len(statics), cnt, focusSlot, off, endT)
}
