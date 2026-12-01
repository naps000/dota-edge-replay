// positions: parse a Dota 2 Source 2 replay (.dem) with dotabuff/manta and emit
// ~1 Hz samples of all 10 heroes (world x/y, hp, mana, level, alive) plus
// hero kill events from the combat log.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"os"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

const ticksPerSec = 30
const nullHandle = 16777215

type HeroInfo struct {
	Slot     int    `json:"slot"` // index into frames' hero arrays
	Name     string `json:"name"` // npc_dota_hero_*
	Class    string `json:"class"`
	Team     int    `json:"team"` // 2 radiant, 3 dire
	PlayerID int32  `json:"player_id"`
	SteamID  uint64 `json:"steam_id"`
	EntIndex int32  `json:"-"`
}

// Frame: per-hero arrays [x, y, hp, maxhp, mana, maxmana, level, alive]
type Frame struct {
	Tick   uint32      `json:"tick"`
	T      float64     `json:"t"` // game clock seconds (0 = horn), pauses removed
	Heroes [][]float64 `json:"h"`
}

type Building struct {
	Name   string   `json:"name"`
	Team   int      `json:"team"`
	X      float64  `json:"x"`
	Y      float64  `json:"y"`
	DeathT *float64 `json:"death_t"` // game clock of destruction, null if standing at end
}

type Kill struct {
	Tick         uint32   `json:"tick"`
	T            float64  `json:"t"`
	Victim       string   `json:"victim"`
	Killer       string   `json:"killer"`
	VictimX      float64  `json:"x"`
	VictimY      float64  `json:"y"`
	Assists      []string `json:"assist_players,omitempty"`
	Reincarnated bool     `json:"will_reincarnate,omitempty"` // Aegis/WK ult: not a real death
}

func worldXY(e *manta.Entity) (float64, float64, bool) {
	cx, ok1 := e.GetUint64("CBodyComponent.m_cellX")
	cy, ok2 := e.GetUint64("CBodyComponent.m_cellY")
	vx, ok3 := e.GetFloat32("CBodyComponent.m_vecX")
	vy, ok4 := e.GetFloat32("CBodyComponent.m_vecY")
	if !(ok1 && ok2 && ok3 && ok4) {
		return 0, 0, false
	}
	// Source 2 Dota: 128-unit cells, world origin offset 16384
	return float64(cx)*128 + float64(vx) - 16384, float64(cy)*128 + float64(vy) - 16384, true
}

func getNum(e *manta.Entity, k string) float64 {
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
	}
	if v != nil {
		var f float64
		if _, err := fmt.Sscan(fmt.Sprint(v), &f); err == nil {
			return f
		}
	}
	return math.NaN()
}

func main() {
	if len(os.Args) < 3 {
		log.Fatal("usage: positions <replay.dem> <out.json> [match_id]")
	}
	f, err := os.Open(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	p, err := manta.NewStreamParser(f)
	if err != nil {
		log.Fatal(err)
	}

	var heroes []*HeroInfo
	heroByName := map[string]*HeroInfo{}
	var gr *manta.Entity
	var pr *manta.Entity
	var frames []Frame
	var kills []Kill
	buildings := map[string]*Building{}
	var buildingOrder []string
	nextSample := uint32(0)
	gameStart := 0.0 // m_flGameStartTime (server seconds)
	// offset between (tick-paused)/30 and server time, calibrated from combat log
	var offsetSamples []float64
	gameState := int32(0)
	gameEnd := 0.0

	pausedTicks := func() float64 {
		if gr == nil {
			return 0
		}
		v := getNum(gr, "m_pGameRules.m_nTotalPausedTicks")
		if math.IsNaN(v) {
			return 0
		}
		return v
	}
	paused := func() bool {
		if gr == nil {
			return false
		}
		b, _ := gr.GetBool("m_pGameRules.m_bGamePaused")
		return b
	}
	// raw server time estimate (before offset calibration): unpaused ticks / 30
	rawTime := func(tick uint32) float64 { return (float64(tick) - pausedTicks()) / ticksPerSec }

	resolveHeroes := func() {
		if pr == nil || len(heroes) == 10 {
			return
		}
		var hs []*HeroInfo
		for i := 0; i < 24; i++ {
			k := fmt.Sprintf("m_vecPlayerTeamData.%04d.m_hSelectedHero", i)
			h, ok := pr.GetUint64(k)
			if !ok || h == nullHandle || h == 0 {
				continue
			}
			he := p.FindEntityByHandle(h)
			if he == nil {
				return // not yet spawned
			}
			nameIdx := int32(getNum(he, "m_pEntity.m_nameStringTableIndex"))
			name, _ := p.LookupStringByIndex("EntityNames", nameIdx)
			team := int32(getNum(he, "m_iTeamNum"))
			pid := int32(getNum(he, "m_iPlayerID"))
			sid, _ := pr.GetUint64(fmt.Sprintf("m_vecPlayerData.%04d.m_iPlayerSteamID", i))
			hs = append(hs, &HeroInfo{Name: name, Class: he.GetClassName(), Team: int(team), PlayerID: pid, SteamID: sid, EntIndex: he.GetIndex()})
		}
		if len(hs) != 10 {
			return
		}
		// order: radiant first then dire, preserving player order
		var ordered []*HeroInfo
		for _, t := range []int{2, 3} {
			for _, h := range hs {
				if h.Team == t {
					ordered = append(ordered, h)
				}
			}
		}
		for i, h := range ordered {
			h.Slot = i
			heroByName[h.Name] = h
		}
		heroes = ordered
		log.Printf("resolved heroes at tick %d", p.Tick)
	}

	sample := func() {
		if len(heroes) != 10 {
			return
		}
		// T temporarily holds raw (unpaused-tick) time; converted to game clock after parse
		fr := Frame{Tick: p.Tick, T: rawTime(p.Tick)}
		for _, h := range heroes {
			e := p.FindEntity(h.EntIndex)
			if e == nil {
				fr.Heroes = append(fr.Heroes, nil)
				continue
			}
			x, y, _ := worldXY(e)
			life := getNum(e, "m_lifeState")
			alive := 0.0
			if life == 0 {
				alive = 1
			}
			fr.Heroes = append(fr.Heroes, []float64{
				math.Round(x), math.Round(y),
				getNum(e, "m_iHealth"), getNum(e, "m_iMaxHealth"),
				math.Round(getNum(e, "m_flMana")), math.Round(getNum(e, "m_flMaxMana")),
				getNum(e, "m_iCurrentLevel"), alive,
			})
		}
		frames = append(frames, fr)
	}

	p.OnEntity(func(e *manta.Entity, op manta.EntityOp) error {
		switch e.GetClassName() {
		case "CDOTAGamerulesProxy":
			gr = e
			if v, ok := e.GetFloat32("m_pGameRules.m_flGameStartTime"); ok && v > 0 {
				gameStart = float64(v)
			}
			if v, ok := e.GetFloat32("m_pGameRules.m_flGameEndTime"); ok && v > 0 {
				gameEnd = float64(v)
			}
			if v := getNum(e, "m_pGameRules.m_nGameState"); !math.IsNaN(v) {
				gameState = int32(v)
			}
		case "CDOTA_PlayerResource":
			pr = e
		case "CDOTA_BaseNPC_Tower", "CDOTA_BaseNPC_Barracks", "CDOTA_BaseNPC_Fort":
			if op.Flag(manta.EntityOpDeleted) || getNum(e, "m_lifeState") != 0 || getNum(e, "m_iHealth") <= 0 {
				nameIdx := int32(getNum(e, "m_pEntity.m_nameStringTableIndex"))
				name, _ := p.LookupStringByIndex("EntityNames", nameIdx)
				if b, ok := buildings[name]; ok && b.DeathT == nil && p.Tick > 0 {
					t := rawTime(p.Tick) // converted to game clock after parse
					b.DeathT = &t
				}
			}
			if op.Flag(manta.EntityOpCreated) {
				nameIdx := int32(getNum(e, "m_pEntity.m_nameStringTableIndex"))
				name, _ := p.LookupStringByIndex("EntityNames", nameIdx)
				if _, seen := buildings[name]; !seen && name != "" {
					x, y, _ := worldXY(e)
					buildings[name] = &Building{Name: name, Team: int(getNum(e, "m_iTeamNum")), X: math.Round(x), Y: math.Round(y)}
					buildingOrder = append(buildingOrder, name)
				}
			}
		}
		if p.Tick >= nextSample {
			resolveHeroes()
			if !paused() {
				sample()
			}
			nextSample = p.Tick + ticksPerSec
		}
		return nil
	})

	p.Callbacks.OnCMsgDOTACombatLogEntry(func(m *dota.CMsgDOTACombatLogEntry) error {
		ts := float64(m.GetTimestamp())
		if ts > 0 && len(offsetSamples) < 50 {
			offsetSamples = append(offsetSamples, ts-rawTime(p.Tick))
		}
		if m.GetType() != dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_DEATH || !m.GetIsTargetHero() || m.GetIsTargetIllusion() {
			return nil
		}
		victim, _ := p.LookupStringByIndex("CombatLogNames", int32(m.GetTargetName()))
		killer, _ := p.LookupStringByIndex("CombatLogNames", int32(m.GetAttackerName()))
		if !strings.HasPrefix(victim, "npc_dota_hero_") {
			return nil
		}
		// reincarnation (WK/Aegis) deaths are still deaths in the log; keep, flag via victim name only
		k := Kill{Tick: p.Tick, T: math.Round((ts-gameStart)*10) / 10, Victim: victim, Killer: killer}
		if h, ok := heroByName[victim]; ok {
			if e := p.FindEntity(h.EntIndex); e != nil {
				k.VictimX, k.VictimY, _ = worldXY(e)
				k.VictimX, k.VictimY = math.Round(k.VictimX), math.Round(k.VictimY)
			}
		}
		k.Reincarnated = m.GetWillReincarnate()
		for _, a := range m.GetAssistPlayers() {
			k.Assists = append(k.Assists, fmt.Sprint(a))
		}
		kills = append(kills, k)
		return nil
	})

	if err := p.Start(); err != nil {
		log.Fatal(err)
	}
	_ = gameState

	// offset stability check
	minO, maxO := math.Inf(1), math.Inf(-1)
	for _, o := range offsetSamples {
		minO = math.Min(minO, o)
		maxO = math.Max(maxO, o)
	}
	log.Printf("frames=%d kills=%d build=%d gameStart=%.2f offset range=[%.3f, %.3f] n=%d", len(frames), len(kills), p.GameBuild, gameStart, minO, maxO, len(offsetSamples))

	// convert raw time -> game clock using median combat-log offset
	off := offsetSamples[len(offsetSamples)/2]
	kept := frames[:0]
	for _, fr := range frames {
		t := fr.T + off - gameStart
		if t < -90 { // keep ~90s of pre-horn
			continue
		}
		if gameEnd > 0 && t > gameEnd-gameStart+3 { // drop post-game
			continue
		}
		fr.T = math.Round(t*10) / 10
		kept = append(kept, fr)
	}
	frames = kept
	var blist []*Building
	for _, n := range buildingOrder {
		b := buildings[n]
		if b.DeathT != nil {
			t := math.Round((*b.DeathT+off-gameStart)*10) / 10
			if gameEnd > 0 && t > gameEnd-gameStart+1 { // removed at server shutdown, not destroyed
				b.DeathT = nil
			} else {
				b.DeathT = &t
			}
		}
		blist = append(blist, b)
	}
	matchID := ""
	if len(os.Args) > 3 {
		matchID = os.Args[3]
	}
	out := map[string]interface{}{
		"match_id":      matchID,
		"game_build":    p.GameBuild,
		"parser":        "github.com/dotabuff/manta v1.5.2",
		"tick_rate":     ticksPerSec,
		"frame_fields":  []string{"x", "y", "hp", "max_hp", "mana", "max_mana", "level", "alive"},
		"coord_formula": "world = cell*128 + vec - 16384 (CBodyComponent m_cellX/Y, m_vecX/Y)",
		"time_note":     "t = game clock seconds (0 = horn); paused intervals not sampled",
		"game_end_t":    math.Round((gameEnd-gameStart)*10) / 10,
		"heroes":        heroes,
		"frames":        frames,
		"kills":         kills,
		"buildings":     blist,
	}
	of, err := os.Create(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	enc := json.NewEncoder(of)
	if err := enc.Encode(out); err != nil {
		log.Fatal(err)
	}
	of.Close()
}
