package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func snap(clock int) *Snapshot {
	s := &Snapshot{}
	s.Map = &MapState{MatchID: "1", Clock: clock, GameState: "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS"}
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
		s.Player = &PlayerState{TeamName: "radiant"}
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
	s.Player = &PlayerState{Gold: 900, TeamName: "dire"}
	s.Hero = &HeroState{Alive: &alive, BuybackCost: &cost}
	s.Items = map[string]struct {
		Name     string `json:"name"`
		Cooldown int    `json:"cooldown"`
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

func TestCooldownsAndReadyAlert(t *testing.T) {
	e := &Engine{Role: 3}
	mk := func(clock, ult, bkb int) *Snapshot {
		s := snap(clock)
		_ = json.Unmarshal([]byte(fmt.Sprintf(`{"hero":{"name":"npc_dota_hero_tidehunter","alive":true},
			"abilities":{"ability0":{"name":"tidehunter_gush","level":4,"cooldown":5},"ability3":{"name":"tidehunter_ravage","level":1,"cooldown":%d,"ultimate":true}},
			"items":{"slot0":{"name":"item_black_king_bar","cooldown":%d},"slot1":{"name":"item_boots","cooldown":0},"stash0":{"name":"item_blink","cooldown":0}}}`, ult, bkb)), s)
		return s
	}
	cds := Cooldowns(mk(600, 80, 30))
	if len(cds) != 2 || cds[0].Label != "Ravage" || !cds[0].Ult || cds[0].Seconds != 80 || cds[1].Label != "Black King Bar" {
		t.Fatalf("cooldowns = %+v", cds)
	}
	e.Update(mk(600, 2, 30))
	got := e.Update(mk(602, 0, 28))
	if len(got) != 1 || got[0].Text != "Ravage ready" {
		t.Fatalf("got %+v", got)
	}
	if got := e.Update(mk(603, 0, 27)); len(got) != 0 {
		t.Fatalf("repeated: %+v", got)
	}
}

func TestEnemyTimer(t *testing.T) {
	bh := Skill{ID: "enigma_black_hole", Name: "Black Hole", CD: []float64{180, 170, 160}, Ult: true}
	if bh.AssumedCooldown(300) != 180 || bh.AssumedCooldown(800) != 170 || bh.AssumedCooldown(2000) != 160 {
		t.Fatalf("assumed cooldowns wrong: %d %d %d", bh.AssumedCooldown(300), bh.AssumedCooldown(800), bh.AssumedCooldown(2000))
	}
	e := &Engine{}
	e.Update(snap(1000))
	e.Cast(bh)
	if tm := e.EnemyTimers()["enigma_black_hole"]; tm != [2]int{170, 170} {
		t.Fatalf("timer = %v", tm)
	}
	var texts []string
	for c := 1001; c <= 1175; c++ {
		for _, a := range e.Update(snap(c)) {
			texts = append(texts, a.Text)
		}
	}
	if len(texts) != 2 || texts[0] != "Black Hole could be back in 15 seconds" || texts[1] != "Black Hole could be ready again" {
		t.Fatalf("got %v", texts)
	}
	if len(e.EnemyTimers()) != 0 {
		t.Fatal("timer not cleared")
	}
}

func TestRoshanAndRefresher(t *testing.T) {
	e := &Engine{}
	e.Update(snap(1200))
	e.RoshanKilled()
	e.Start("x", "X", 100, 0, "", "X done")
	e.Refreshed([]string{"x"})
	var texts []string
	for c := 1201; c <= 1200+660; c++ {
		for _, a := range e.Update(snap(c)) {
			texts = append(texts, clockStr(c)+" "+a.Text)
		}
	}
	want := []string{"24:30 Aegis expires in 30 seconds", "25:00 Aegis has expired", "28:00 Roshan can respawn from now",
		"30:30 Roshan is up within 30 seconds", "31:00 Roshan is up"}
	if fmt.Sprint(texts) != fmt.Sprint(want) {
		t.Fatalf("got %v", texts)
	}
	e.RoshanKilled() // second kill: one minute faster (7.42)
	if tm := e.EnemyTimers(); tm["rosh_min"][1] != 420 || tm["rosh_max"][1] != 600 {
		t.Fatalf("second Roshan window = %v", tm)
	}
	e.TormentorKilled()
	if e.EnemyTimers()["tormentor"][1] != 600 {
		t.Fatal("tormentor timer")
	}
}

func TestTipsFollowLineupNightAndBenchmarks(t *testing.T) {
	at := 270
	e := &Engine{Role: 1, Enemies: []string{"riki", "weaver", "night_stalker"},
		EnemyNames: map[string]string{"riki": "Riki", "weaver": "Weaver", "night_stalker": "Night Stalker"},
		Bench:      map[string]map[string]int{"1": {"5": 23}},
		Tips: []Tip{
			{ID: "invis", Enemy: []string{"riki", "weaver"}, Roles: []int{1, 5}, Text: "{enemy} can go invisible"},
			{ID: "ns", Enemy: []string{"night_stalker"}, At: &at, Text: "Night Stalker soon"},
			{ID: "absent", Enemy: []string{"enigma"}, Text: "never"},
			{ID: "support_only", Enemy: []string{"riki"}, Roles: []int{5}, Text: "never for a carry"},
			{ID: "smoke", Night: true, After: 100, Text: "Smoke up"},
		}}
	var texts []string
	day, lh := true, 30
	for c := 0; c <= 400; c++ {
		s := snap(c)
		if c >= 300 {
			day = false
		}
		d := day
		s.Map.Daytime = &d
		s.Player = &PlayerState{LastHits: &lh}
		for _, a := range e.Update(s) {
			texts = append(texts, clockStr(c)+" "+a.Text)
		}
	}
	want := []string{"0:00 Riki and Weaver can go invisible", "4:30 Night Stalker soon", "5:00 Smoke up",
		"5:12 30 last hits at 5 minutes: ahead of high-level players in your role, who average 23"}
	if fmt.Sprint(texts) != fmt.Sprint(want) {
		t.Fatalf("got %q", texts)
	}
}

func TestLearnedNotes(t *testing.T) {
	e := &Engine{Role: 5, Enemies: []string{"antimage"}, FirstSmoke: 700,
		Profiles: map[string]Profile{
			"antimage":       {Enemy: []Note{{At: 600, Text: "Anti-Mage mostly farms between 10 and 15 minutes"}}, Own: []Note{{At: 100, Text: "never: he is the enemy"}}},
			"crystal_maiden": {Own: []Note{{At: 630, Text: "High-level Crystal Maiden players have Glimmer Cape by 13:00"}}},
		}}
	var texts []string
	for c := 590; c <= 700; c++ {
		s := snap(c)
		s.Hero = &HeroState{Name: "npc_dota_hero_crystal_maiden"}
		for _, a := range e.Update(s) {
			texts = append(texts, clockStr(c)+" "+a.Text)
		}
	}
	want := []string{"10:00 Anti-Mage mostly farms between 10 and 15 minutes", "10:30 High-level Crystal Maiden players have Glimmer Cape by 13:00",
		"10:42 High-level teams use their first smoke around 11:40. Do you have one ready?"}
	if fmt.Sprint(texts) != fmt.Sprint(want) {
		t.Fatalf("got %q", texts)
	}
}

func TestNotesFollowEnemyRole(t *testing.T) {
	var p Profile
	_ = json.Unmarshal([]byte(`{"enemy":[{"at":600,"text":"generic"}],"by_role":{"4":{"enemy":[{"at":600,"text":"as soft support"}]}}}`), &p)
	run := func(role int) string {
		e := &Engine{Role: 1, Enemies: []string{"earthshaker"}, EnemyRoles: map[string]int{"earthshaker": role}, Profiles: map[string]Profile{"earthshaker": p},
			Tips: []Tip{{ID: "stack", Enemy: []string{"earthshaker"}, EnemyRoles: []int{1, 2, 3}, Text: "{enemy} farms stacks"}}}
		var texts []string
		for c := 590; c <= 640; c++ {
			for _, a := range e.Update(snap(c)) {
				texts = append(texts, a.Text)
			}
		}
		return strings.Join(texts, " | ")
	}
	if got := run(2); got != "earthshaker farms stacks | generic" {
		t.Fatalf("mid: %q", got)
	}
	if got := run(4); got != "as soft support" {
		t.Fatalf("support: %q", got)
	}
}

func TestUtilitiesAndCounters(t *testing.T) {
	e := &Engine{Role: 5, Enemies: []string{"riki"}, EnemyNames: map[string]string{"riki": "Riki"},
		Counters: map[string][]Note{"riki": {{At: 540, Text: "Against Riki, buy Force Staff"}}}}
	var texts []string
	for c := 470; c <= 560; c++ {
		s := snap(c)
		_ = json.Unmarshal([]byte(`{"hero":{"alive":true},"items":{"slot0":{"name":"item_boots"},"teleport0":{"name":"item_tpscroll","cooldown":40}}}`), s)
		for _, a := range e.Update(s) {
			texts = append(texts, clockStr(c)+" "+a.Text)
		}
		if c == 470 {
			if cds := Cooldowns(s); len(cds) != 1 || cds[0].Name != "item_tpscroll" {
				t.Fatalf("TP cooldown missing: %+v", cds)
			}
		}
	}
	want := []string{"8:00 No detection in your inventory, and Riki can go invisible", "9:00 Against Riki, buy Force Staff"}
	if fmt.Sprint(texts) != fmt.Sprint(want) {
		t.Fatalf("got %q", texts)
	}
	s := snap(600)
	_ = json.Unmarshal([]byte(`{"items":{"slot0":{"name":"item_dust"},"stash1":{"name":"item_blink"},"neutral0":{"name":"item_x"}}}`), s)
	if o := Owned(s); !o["dust"] || !o["blink"] || o["x"] {
		t.Fatalf("owned = %v", o)
	}
}

func TestLosingLaneAdvice(t *testing.T) {
	run := func(role, lh, deaths int) (texts []string) {
		e := &Engine{Role: role, Bench: map[string]map[string]int{"1": {"5": 22}}}
		for c := 295; c <= 330; c++ {
			s := snap(c)
			s.Player = &PlayerState{LastHits: &lh, Deaths: &deaths}
			for _, a := range e.Update(s) {
				texts = append(texts, a.Text)
			}
		}
		return
	}
	if got := run(1, 9, 0); len(got) == 0 || !strings.HasPrefix(got[0], "You are behind in lane") {
		t.Fatalf("carry far behind: %q", got)
	}
	if got := run(5, 0, 2); len(got) != 1 || !strings.HasPrefix(got[0], "Your lane is behind") {
		t.Fatalf("support with two deaths: %q", got)
	}
	for _, a := range run(1, 21, 0) {
		if strings.Contains(a, "behind in lane") {
			t.Fatalf("on-pace carry got lane advice: %q", a)
		}
	}
}

func TestGuidanceLevels(t *testing.T) {
	s := &server{cfg: config{Level: "some", Cats: map[string]bool{"tips": true}}}
	if !s.allowed("enemy_threats") || !s.allowed("timers") || s.allowed("tips") || s.allowed("enemy_items") {
		t.Fatal("some: should keep threats and timers, drop general tips and plain item timings")
	}
	s.cfg.Level = "full"
	for _, c := range Categories {
		if !s.allowed(c[0]) {
			t.Fatalf("full should allow %s", c[0])
		}
	}
	s.cfg.Level = "notes"
	for _, c := range Categories {
		if s.allowed(c[0]) {
			t.Fatalf("notes is silent, but allows %s", c[0])
		}
	}
	s.cfg.Level = "custom"
	if !s.allowed("tips") || s.allowed("timers") {
		t.Fatal("custom should follow the player's own choice")
	}
	if noteCat("item", "enemy") != "enemy_items" || noteCat("item_spike", "enemy") != "enemy_threats" || noteCat("ult", "ally") != "allies" {
		t.Fatal("note categories")
	}
}

// A hero wears one pair of boots: with Power Treads on, Phase Boots must not be suggested, and the reverse.
func TestBuildSuggestsOnlyOnePairOfBoots(t *testing.T) {
	s := &server{cfg: config{Role: 1}, engine: &Engine{}}
	if err := json.Unmarshal(buildsJSON, &s.builds); err != nil {
		t.Fatal(err)
	}
	hero, role := "", ""
	for h, roles := range s.builds.Builds { // any build that lists both boots
		for r, b := range roles {
			n := 0
			for _, it := range b.Items {
				if it.Item == "phase_boots" || it.Item == "power_treads" {
					n++
				}
			}
			if n == 2 {
				hero, role = h, r
			}
		}
	}
	if hero == "" {
		t.Skip("no build lists both Phase Boots and Power Treads")
	}
	s.hero = "npc_dota_hero_" + hero
	fmt.Sscan(role, &s.cfg.Role)
	boots := func(owned map[string]bool) []string {
		s.owned = owned
		var out []string
		for _, it := range s.buildView()["items"].([]map[string]any) {
			if contains(bootChoices, it["item"].(string)) {
				out = append(out, it["item"].(string))
			}
		}
		return out
	}
	if got := boots(map[string]bool{}); len(got) != 1 {
		t.Fatalf("no boots yet: want one suggestion, got %v", got)
	}
	if got := boots(map[string]bool{"power_treads": true}); len(got) != 1 || got[0] != "power_treads" {
		t.Fatalf("wearing Power Treads: want only power_treads, got %v", got)
	}
	if got := boots(map[string]bool{"phase_boots": true}); len(got) != 1 || got[0] != "phase_boots" {
		t.Fatalf("wearing Phase Boots: want only phase_boots, got %v", got)
	}
	if next := s.buildView()["next"]; next != nil && contains(bootChoices, next.(map[string]any)["item"].(string)) {
		t.Fatalf("next item is another pair of boots: %v", next)
	}
	if got := boots(map[string]bool{"guardian_greaves": true}); len(got) != 0 && !(len(got) == 1 && got[0] == "arcane_boots") {
		t.Fatalf("wearing Guardian Greaves: want no other boots, got %v", got)
	}
}

// The overlay page is one file of inline script. A careless edit once removed the code that lets the window
// take clicks; this keeps the pieces every button depends on from disappearing unnoticed.
func TestOverlayPageKeepsItsClickCode(t *testing.T) {
	page := string(overlayHTML)
	for _, need := range []string{
		"const setClickable =", `addEventListener("mousemove"`, "function finishPicker()", "async function openPicker()",
		"function drawGuide()", "async function renderDraft()", "function draftStep(", "async function autoDetect(", "window.setInteract =", "function toast(",
	} {
		if !strings.Contains(page, need) {
			t.Errorf("overlay.html lost %q", need)
		}
	}
}
