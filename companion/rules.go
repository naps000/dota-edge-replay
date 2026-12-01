package main

import (
	"fmt"
	"sort"
	"strings"
)

// Rule is a timed reminder: it fires Lead seconds before each occurrence First, First+Every, ... (<= Until).
type Rule struct {
	ID    string `json:"id"`
	Text  string `json:"text"`
	First int    `json:"first"`
	Every int    `json:"every,omitempty"`
	Until int    `json:"until,omitempty"`
	Lead  int    `json:"lead"`
	Roles []int  `json:"roles,omitempty"`
	Off   bool   `json:"off,omitempty"`
}

func (r Rule) forRole(role int) bool {
	if r.Off {
		return false
	}
	if len(r.Roles) == 0 {
		return true
	}
	for _, x := range r.Roles {
		if x == role {
			return true
		}
	}
	return false
}

// next returns the first occurrence at or after clock, or ok=false when the rule is over.
func (r Rule) next(clock int) (at int, ok bool) {
	at = r.First
	if clock > r.First {
		if r.Every <= 0 {
			return 0, false
		}
		n := (clock - r.First + r.Every - 1) / r.Every
		at = r.First + n*r.Every
	}
	if r.Until > 0 && at > r.Until {
		return 0, false
	}
	return at, true
}

func clockStr(t int) string {
	sign := ""
	if t < 0 {
		sign, t = "-", -t
	}
	return fmt.Sprintf("%s%d:%02d", sign, t/60, t%60)
}

// Snapshot is the part of Dota's Game State Integration payload the companion uses.
// Pointer / map fields stay nil when the game does not send them, so rules can tell "absent" from "empty".
type Snapshot struct {
	Map *struct {
		MatchID      string `json:"matchid"`
		Clock        int    `json:"clock_time"`
		GameState    string `json:"game_state"`
		Paused       bool   `json:"paused"`
		WardCooldown *int   `json:"ward_purchase_cooldown"`
	} `json:"map"`
	Player *struct {
		Gold     int    `json:"gold"`
		TeamName string `json:"team_name"`
	} `json:"player"`
	Hero *struct {
		Name            string `json:"name"`
		Alive           *bool  `json:"alive"`
		RespawnSeconds  int    `json:"respawn_seconds"`
		BuybackCost     *int   `json:"buyback_cost"`
		BuybackCooldown int    `json:"buyback_cooldown"`
	} `json:"hero"`
	Items map[string]struct {
		Name string `json:"name"`
	} `json:"items"`
	Buildings map[string]map[string]struct {
		Health int `json:"health"`
	} `json:"buildings"`
	Auth *struct {
		Token string `json:"token"`
	} `json:"auth"`
}

type Alert struct {
	ID    string `json:"id"`
	Clock int    `json:"clock"`
	Text  string `json:"text"`
	Kind  string `json:"kind"` // timer | state
}

// Engine turns a stream of snapshots into alerts. It remembers what it already said for the current match.
type Engine struct {
	Rules     []Rule
	Role      int
	match     string
	lastClock int
	fired     map[string]int // key -> clock when last fired
	towers    map[string]bool
	wardCD    int
	wasAlive  bool
	started   bool
}

func (e *Engine) reset(match string) {
	e.match, e.fired, e.towers, e.wardCD, e.wasAlive, e.started = match, map[string]int{}, nil, -1, true, true
}

// once reports whether key may fire now: never fired, or last fired at least `again` seconds ago (again > 0).
func (e *Engine) once(key string, clock, again int) bool {
	if last, ok := e.fired[key]; ok && (again <= 0 || clock-last < again) {
		return false
	}
	e.fired[key] = clock
	return true
}

func towerLabel(name string) string {
	n := strings.NewReplacer("dota_goodguys_", "", "dota_badguys_", "", "tower", "tier ", "_", " ").Replace(name)
	return strings.TrimSpace(n) + " tower"
}

// Update evaluates one snapshot and returns the alerts to announce, oldest first.
func (e *Engine) Update(s *Snapshot) []Alert {
	if s.Map == nil {
		return nil
	}
	clock := s.Map.Clock
	// a new match, or the clock jumping back, starts a fresh game
	if !e.started || s.Map.MatchID != e.match || clock < e.lastClock-30 {
		e.reset(s.Map.MatchID)
	}
	e.lastClock = clock
	live := s.Map.GameState == "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS" || s.Map.GameState == "DOTA_GAMERULES_STATE_PRE_GAME"
	if !live || s.Map.Paused {
		return nil
	}
	var out []Alert
	say := func(id, kind, text string) { out = append(out, Alert{ID: id, Clock: clock, Text: text, Kind: kind}) }

	for _, r := range e.Rules {
		if !r.forRole(e.Role) {
			continue
		}
		at, ok := r.next(clock)
		if !ok || clock < at-r.Lead || clock >= at {
			continue
		}
		if e.once(fmt.Sprintf("%s@%d", r.ID, at), clock, 0) {
			say(r.ID, "timer", strings.ReplaceAll(r.Text, "{at}", clockStr(at)))
		}
	}

	alive := s.Hero == nil || s.Hero.Alive == nil || *s.Hero.Alive
	support := e.Role == 4 || e.Role == 5

	// own towers: a tower that was standing and is now gone or at 0 health
	if s.Player != nil && s.Buildings != nil {
		mine := s.Buildings[s.Player.TeamName]
		if mine != nil {
			now := map[string]bool{}
			for name, b := range mine {
				if strings.Contains(name, "tower") && b.Health > 0 {
					now[name] = true
				}
			}
			var lost []string
			for name := range e.towers {
				if !now[name] {
					lost = append(lost, name)
				}
			}
			sort.Strings(lost)
			for _, name := range lost {
				tip := "The enemy has more room now, play behind your vision"
				if support {
					tip = "Place defensive wards and protect that side of the map"
				}
				say("tower_lost", "state", fmt.Sprintf("Lost your %s. %s", towerLabel(name), tip))
			}
			e.towers = now
		}
	}

	// no town portal scroll (only when the game reports the TP slot)
	if tp, ok := s.Items["teleport0"]; ok && clock > 180 && alive && (tp.Name == "empty" || tp.Name == "") {
		if e.once("no_tp", clock, 150) {
			say("no_tp", "state", "You have no TP scroll")
		}
	}

	// observer wards back in stock
	if s.Map.WardCooldown != nil {
		cd := *s.Map.WardCooldown
		if support && e.wardCD > 0 && cd == 0 {
			say("wards", "state", "Observer ward is back in stock")
		}
		e.wardCD = cd
	}

	// buyback gold after 25:00
	if s.Hero != nil && s.Hero.BuybackCost != nil && s.Player != nil && clock >= 1500 && s.Hero.BuybackCooldown == 0 {
		if short := *s.Hero.BuybackCost - s.Player.Gold; short > 0 && e.once("no_buyback", clock, 240) {
			say("no_buyback", "state", fmt.Sprintf("No buyback: you are %d gold short", short))
		}
	}

	// death
	if !alive && e.wasAlive && clock > 0 && s.Hero != nil && s.Hero.RespawnSeconds > 0 {
		say("death", "state", fmt.Sprintf("Respawn in %d seconds. Check the map and plan your next move", s.Hero.RespawnSeconds))
	}
	e.wasAlive = alive
	return out
}
