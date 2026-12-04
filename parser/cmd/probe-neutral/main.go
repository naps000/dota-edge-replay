// probe-neutral: step-3 investigation of neutral items (dev tool). Prints every change of each hero's neutral slot
// (m_hItems 16) and enchantment slot (17) at packet resolution, the FoundNeutralItem user messages, the combat-log
// NEUTRAL_ITEM_EARNED / ITEM / PURCHASE rows naming neutral items, and the fields of one neutral item entity, so we can
// see what the replay says about where a neutral item came from. Prints no player names or ids.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"os"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

func main() {
	f, err := os.Open(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	p, _ := manta.NewStreamParser(f)
	itemIDs := map[string]string{} // optional: OpenDota constants item_ids.json (id -> name) as the 2nd argument
	if len(os.Args) > 2 {
		if b, err := os.ReadFile(os.Args[2]); err == nil {
			json.Unmarshal(b, &itemIDs)
		}
	}
	var gr *manta.Entity
	gameStart := 0.0
	var off float64
	haveOff := false
	num := func(e *manta.Entity, k string) float64 {
		switch t := e.Get(k).(type) {
		case int32:
			return float64(t)
		case uint32:
			return float64(t)
		case uint64:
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
	gt := func() float64 {
		paused := 0.0
		if gr != nil {
			if v := num(gr, "m_pGameRules.m_nTotalPausedTicks"); !math.IsNaN(v) {
				paused = v
			}
		}
		return (float64(p.Tick)-paused)/30 + off - gameStart
	}
	clk := func(t float64) string {
		s := ""
		if t < 0 {
			s, t = "-", -t
		}
		return fmt.Sprintf("%s%d:%06.3f", s, int(t)/60, math.Mod(t, 60))
	}
	ename := func(e *manta.Entity) string {
		if e == nil {
			return ""
		}
		i := num(e, "m_pEntity.m_nameStringTableIndex")
		if math.IsNaN(i) {
			return ""
		}
		s, _ := p.LookupStringByIndex("EntityNames", int32(i))
		return s
	}
	clName := func(i uint32) string { s, _ := p.LookupStringByIndex("CombatLogNames", int32(i)); return s }
	type slotKey struct {
		hero int32
		slot int
	}
	last := map[slotKey]uint64{}
	heroName := map[int32]string{}
	heroByPID := map[int32]string{}
	dumped := false
	changes := map[string]int{}
	p.OnEntity(func(e *manta.Entity, op manta.EntityOp) error {
		cn := e.GetClassName()
		if cn == "CDOTAGamerulesProxy" {
			gr = e
			if v := num(e, "m_pGameRules.m_flGameStartTime"); v > 0 {
				gameStart = v
			}
		}
		if !strings.HasPrefix(cn, "CDOTA_Unit_Hero_") {
			return nil
		}
		if pid := num(e, "m_iPlayerID"); !math.IsNaN(pid) && e.Get("m_hReplicatingOtherHeroModel") != nil && num(e, "m_hReplicatingOtherHeroModel") == 16777215 {
			heroByPID[int32(pid)] = ename(e)
		}
		if !haveOff {
			return nil
		}
		if num(e, "m_hReplicatingOtherHeroModel") != 16777215 {
			return nil // illusion
		}
		idx := e.GetIndex()
		heroName[idx] = ename(e)
		for _, slot := range []int{16, 17} {
			h := uint64(16777215)
			if v := num(e, fmt.Sprintf("m_hItems.%04d", slot)); !math.IsNaN(v) {
				h = uint64(v)
			}
			k := slotKey{idx, slot}
			old, seen := last[k]
			last[k] = h
			if !seen || old == h {
				continue
			}
			on, nn := ename(p.FindEntityByHandle(old)), ename(p.FindEntityByHandle(h))
			kind := "swapped"
			if old == 16777215 {
				kind = "gained"
			} else if h == 16777215 {
				kind = "lost"
			}
			where := ""
			if old != 16777215 { // where did the old item go: backpack, stash, gone?
				where = "old item now: not in this hero's slots"
				for s := 0; s < 19; s++ {
					if x := num(e, fmt.Sprintf("m_hItems.%04d", s)); !math.IsNaN(x) && uint64(x) == old {
						where = fmt.Sprintf("old item now in slot %d", s)
					}
				}
			}
			sn := map[int]string{16: "neutral", 17: "enchantment"}[slot]
			changes[sn+" "+kind]++
			fmt.Printf("SLOT %s tick=%d hero=%s slot=%s %s %q -> %q  %s\n", clk(gt()), p.Tick, heroName[idx], sn, kind, on, nn, where)
			if !dumped && h != 16777215 {
				if ie := p.FindEntityByHandle(h); ie != nil {
					dumped = true
					var ks []string
					for k, v := range ie.Map() {
						lk := strings.ToLower(k)
						if strings.Contains(lk, "steam") || strings.Contains(lk, "account") {
							continue
						}
						ks = append(ks, fmt.Sprintf("%s = %v", k, v))
					}
					sort.Strings(ks)
					fmt.Printf("== fields of item entity %s (%s):\n  %s\n", nn, ie.GetClassName(), strings.Join(ks, "\n  "))
				}
			}
		}
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_FoundNeutralItem(func(m *dota.CDOTAUserMsg_FoundNeutralItem) error {
		it := itemIDs[fmt.Sprint(m.GetItemAbilityId())]
		en := itemIDs[fmt.Sprint(m.GetEnhancementAbilityId())]
		hero := heroByPID[m.GetPlayerId()*2]
		fmt.Printf("FOUND_NEUTRAL %s tick=%d player_slot_id=%d hero=%s item_id=%d item=%q enhancement_id=%d tier=%d tier_item_count=%d enhancement=%q enh_level=%d trinket_level=%d\n",
			clk(gt()), p.Tick, m.GetPlayerId(), hero, m.GetItemAbilityId(), it, m.GetEnhancementAbilityId(), m.GetItemTier(), m.GetTierItemCount(), en, m.GetEnhancementLevel(), m.GetTrinketLevel())
		return nil
	})
	p.Callbacks.OnCDOTAUserMsg_NeutralCraftAvailable(func(m *dota.CDOTAUserMsg_NeutralCraftAvailable) error {
		fmt.Printf("NEUTRAL_CRAFT_AVAILABLE %s tick=%d\n", clk(gt()), p.Tick)
		return nil
	})
	p.Callbacks.OnCMsgDOTACombatLogEntry(func(m *dota.CMsgDOTACombatLogEntry) error {
		ts := float64(m.GetTimestamp())
		if !haveOff && ts > 0 && gr != nil {
			paused := num(gr, "m_pGameRules.m_nTotalPausedTicks")
			if math.IsNaN(paused) {
				paused = 0
			}
			off, haveOff = ts-(float64(p.Tick)-paused)/30, true
		}
		t := m.GetType()
		inf, val := clName(m.GetInflictorName()), clName(m.GetValue())
		if t == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_NEUTRAL_ITEM_EARNED ||
			(t == dota.DOTA_COMBATLOG_TYPES_DOTA_COMBATLOG_PURCHASE && (strings.Contains(val, "token") || strings.Contains(val, "enhancement"))) {
			fmt.Printf("CLOG %s %s att=%s tgt=%s inflictor=%q value=%d(%q) neutral_camp_type=%d team=%d\n", clk(ts-gameStart), strings.TrimPrefix(t.String(), "DOTA_COMBATLOG_"),
				clName(m.GetAttackerName()), clName(m.GetTargetName()), inf, m.GetValue(), val, m.GetNeutralCampType(), m.GetAttackerTeam())
		}
		return nil
	})
	if err := p.Start(); err != nil {
		log.Printf("parse: %v", err)
	}
	fmt.Println("== slot changes:", changes)
}
