package main

import "testing"

func snap(clock int) *Snapshot {
	s := &Snapshot{}
	s.Map = &struct {
		MatchID      string `json:"matchid"`
		Clock        int    `json:"clock_time"`
		GameState    string `json:"game_state"`
		Paused       bool   `json:"paused"`
		WardCooldown *int   `json:"ward_purchase_cooldown"`
	}{MatchID: "1", Clock: clock, GameState: "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS"}
	return s
}

func ids(a []Alert) (out []string) {
	for _, x := range a {
		out = append(out, x.ID)
	}
	return
}

func TestTimerFiresOncePerOccurrenceAndRespectsRole(t *testing.T) {
	rules := []Rule{
		{ID: "water", Text: "Water runes at {at}", First: 120, Every: 120, Until: 240, Lead: 20, Roles: []int{2}},
		{ID: "lotus", Text: "Lotus", First: 180, Every: 180, Lead: 20, Roles: []int{5}},
	}
	e := &Engine{Rules: rules, Role: 2}
	count := map[string]int{}
	var text string
	for c := 0; c <= 400; c++ {
		for _, a := range e.Update(snap(c)) {
			count[a.ID]++
			if text == "" {
				text = a.Text
			}
		}
	}
	if count["water"] != 2 || count["lotus"] != 0 {
		t.Fatalf("got %v, want water twice and no lotus for mid", count)
	}
	if text != "Water runes at 2:00" {
		t.Fatalf("text = %q", text)
	}
}

func TestNoAlertsWhilePausedOrOutsideWindow(t *testing.T) {
	e := &Engine{Rules: []Rule{{ID: "r", Text: "x", First: 120, Lead: 20}}}
	s := snap(110)
	s.Map.Paused = true
	if got := e.Update(s); len(got) != 0 {
		t.Fatalf("paused game alerted: %v", got)
	}
	if got := e.Update(snap(125)); len(got) != 0 { // joined after the moment passed
		t.Fatalf("late alert: %v", got)
	}
}

func TestTowerLostAndNewMatchResets(t *testing.T) {
	e := &Engine{Role: 5}
	mk := func(clock, hp int, match string) *Snapshot {
		s := snap(clock)
		s.Map.MatchID = match
		s.Player = &struct {
			Gold     int    `json:"gold"`
			TeamName string `json:"team_name"`
		}{TeamName: "radiant"}
		s.Buildings = map[string]map[string]struct {
			Health int `json:"health"`
		}{"radiant": {"dota_goodguys_tower1_mid": {Health: hp}}}
		return s
	}
	if got := e.Update(mk(500, 900, "1")); len(got) != 0 {
		t.Fatalf("alert on first sight: %v", got)
	}
	got := e.Update(mk(510, 0, "1"))
	if len(got) != 1 || got[0].ID != "tower_lost" {
		t.Fatalf("want tower_lost, got %v", ids(got))
	}
	if got := e.Update(mk(520, 0, "1")); len(got) != 0 {
		t.Fatalf("repeated: %v", got)
	}
	if got := e.Update(mk(10, 0, "2")); len(got) != 0 { // next match starts with that tower already absent in the feed
		t.Fatalf("new match alerted: %v", ids(got))
	}
}

func TestStateRules(t *testing.T) {
	e := &Engine{Role: 1}
	s := snap(1600)
	alive, cost := true, 1500
	s.Player = &struct {
		Gold     int    `json:"gold"`
		TeamName string `json:"team_name"`
	}{Gold: 900, TeamName: "dire"}
	s.Hero = &struct {
		Name            string `json:"name"`
		Alive           *bool  `json:"alive"`
		RespawnSeconds  int    `json:"respawn_seconds"`
		BuybackCost     *int   `json:"buyback_cost"`
		BuybackCooldown int    `json:"buyback_cooldown"`
	}{Alive: &alive, BuybackCost: &cost}
	s.Items = map[string]struct {
		Name string `json:"name"`
	}{"teleport0": {Name: "empty"}}
	got := ids(e.Update(s))
	if len(got) != 2 || got[0] != "no_tp" || got[1] != "no_buyback" {
		t.Fatalf("got %v", got)
	}
	s.Map.Clock = 1610
	if got := e.Update(s); len(got) != 0 {
		t.Fatalf("repeated too soon: %v", ids(got))
	}
}
