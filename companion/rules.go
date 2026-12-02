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

type MapState struct {
	MatchID      string `json:"matchid"`
	Clock        int    `json:"clock_time"`
	GameState    string `json:"game_state"`
	Paused       bool   `json:"paused"`
	WardCooldown *int   `json:"ward_purchase_cooldown"`
	Daytime      *bool  `json:"daytime"`
}

type PlayerState struct {
	Gold     int    `json:"gold"`
	TeamName string `json:"team_name"`
	LastHits *int   `json:"last_hits"`
	Deaths   *int   `json:"deaths"`
}

type HeroState struct {
	Name            string `json:"name"`
	Alive           *bool  `json:"alive"`
	RespawnSeconds  int    `json:"respawn_seconds"`
	BuybackCost     *int   `json:"buyback_cost"`
	BuybackCooldown int    `json:"buyback_cooldown"`
}

// Snapshot is the part of Dota's Game State Integration payload the companion uses.
// Pointer / map fields stay nil when the game does not send them, so rules can tell "absent" from "empty".
type Snapshot struct {
	Map    *MapState    `json:"map"`
	Player *PlayerState `json:"player"`
	Hero   *HeroState   `json:"hero"`
	Items  map[string]struct {
		Name     string `json:"name"`
		Cooldown int    `json:"cooldown"`
	} `json:"items"`
	Abilities map[string]struct {
		Name     string `json:"name"`
		Level    int    `json:"level"`
		Cooldown int    `json:"cooldown"`
		Ultimate bool   `json:"ultimate"`
		Passive  bool   `json:"passive"`
	} `json:"abilities"`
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
	Short string `json:"short,omitempty"` // one-line form for the screen; Text is spoken
	Cat   string `json:"cat"`             // category, for the guidance level (see Categories)
	Kind  string `json:"kind"`            // timer | state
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
	cds       map[string]int // ability / item name -> last seen cooldown
	midasIdle int            // clock when Hand of Midas became ready, -1 if not tracked
	enemy     map[string]*enemyTimer

	Tips       []Tip
	Enemies    []string                  // enemy hero keys the player picked
	EnemyRoles map[string]int            // enemy hero key -> position 1-5 (guessed, then corrected by the player)
	Allies     []string                  // teammates' heroes, from the draft panel
	EnemyNames map[string]string         // hero key -> display name
	Bench      map[string]map[string]int // position -> minute -> median last hits (benchmarks.json)
	OwnSkip    func(Note) bool           // own-hero notes that no longer apply (item already bought, other boots chosen)
	Counters   map[string][]Note         // enemy hero key -> counter-item notes (builds.json)
	Profiles   map[string]Profile        // hero key -> what high-level games show (profiles.json)
	FirstSmoke int                       // median time of a team's first smoke, 0 if unknown
	wasDay     *bool
	queue      []Alert // tips wait here so they are spoken one at a time
	lastTip    int
	roshKills  int
}

// Profile holds notes learned from high-level games of one hero: Enemy notes are spoken when that hero is
// on the other team, Own notes when the player is on it.
type Profile struct {
	Name      string              `json:"name"`
	Games     int                 `json:"games"`
	Position  int                 `json:"position"`   // most common position
	RoleShare map[string]float64  `json:"role_share"` // position -> share of games
	Enemy     []Note              `json:"enemy"`
	Own       []Note              `json:"own"`
	Ally      []Note              `json:"ally"` // spoken when the hero is a teammate
	ByRole    map[string]struct { // notes specific to one position, when there are enough games
		Enemy []Note `json:"enemy"`
		Own   []Note `json:"own"`
	} `json:"by_role"`
}

// notesFor returns the hero's notes for a position, falling back to the all-positions notes.
func (p Profile) notesFor(role int) (enemy, own []Note) {
	if r, ok := p.ByRole[fmt.Sprint(role)]; ok {
		return r.Enemy, r.Own
	}
	return p.Enemy, p.Own
}

type Note struct {
	Kind  string `json:"kind"`  // lane | spike | gank | ult | window | item | item_spike | phase | own_item
	At    int    `json:"at"`    // when to say it (game clock)
	T     int    `json:"t"`     // usual time of the event it announces
	Short string `json:"short"` // one line for the screen
	Text  string `json:"text"`  // full sentence, spoken
}

// Categories of alerts and notes. The guidance level chooses which ones are spoken and shown.
var Categories = [][2]string{
	{"timers", "Rune, lotus and spawn timers"},
	{"objectives", "Roshan and Tormentor windows"},
	{"state", "My status: TP, buyback, detection, wards, lost tower"},
	{"cooldowns", "My ultimate and Midas ready"},
	{"own", "My hero: pace, spikes, danger windows, last-hit checks, can afford"},
	{"enemy_threats", "Enemy threats: level and item spikes, ganks, ultimates, kill windows"},
	{"enemy_items", "Enemy item timings"},
	{"enemy_phases", "Enemy fighting and farming phases"},
	{"enemy_timers", "Enemy cooldown timers I started"},
	{"allies", "Ally timings"},
	{"counters", "Counter items"},
	{"tips", "General tips: night, smoke, stacks, lineup"},
}

// Levels are the guidance presets: which categories pop up and are spoken. "custom" uses the player's own choice.
// "notes" is silent: nothing pops up, the coming-up list still shows every note.
var Levels = map[string][]string{
	"full":  {"timers", "objectives", "state", "cooldowns", "own", "enemy_threats", "enemy_items", "enemy_phases", "enemy_timers", "allies", "counters", "tips"},
	"some":  {"timers", "objectives", "state", "enemy_threats", "enemy_timers", "counters"},
	"notes": {},
}

// noteCat maps a learned note's kind to its category.
func noteCat(kind, who string) string {
	if who != "enemy" {
		return map[string]string{"ally": "allies", "own": "own"}[who]
	}
	switch kind {
	case "item":
		return "enemy_items"
	case "phase":
		return "enemy_phases"
	}
	return "enemy_threats"
}

var alertCat = map[string]string{
	"tower_lost": "state", "no_tp": "state", "wards": "state", "no_buyback": "state", "death": "state", "no_detection": "state",
	"ready": "cooldowns", "midas": "cooldowns", "timer_soon": "enemy_timers", "timer_done": "enemy_timers", "afford": "own",
}

// Upcoming lists the next learned notes for this match (enemies in their positions, the player's hero, allies),
// soonest first: what the overlay shows as a one-line-per-item feed.
func (e *Engine) Upcoming(hero string, limit int, allowed func(string) bool) []map[string]any {
	type item struct {
		n    Note
		kind string
	}
	var all []item
	for _, k := range e.Enemies {
		notes, _ := e.Profiles[k].notesFor(e.EnemyRoles[k])
		for _, n := range notes {
			all = append(all, item{n, "enemy"})
		}
	}
	for _, k := range e.Allies {
		for _, n := range e.Profiles[k].Ally {
			all = append(all, item{n, "ally"})
		}
	}
	_, mine := e.Profiles[strings.TrimPrefix(hero, "npc_dota_hero_")].notesFor(e.Role)
	for _, n := range mine {
		if e.OwnSkip == nil || !e.OwnSkip(n) {
			all = append(all, item{n, "own"})
		}
	}
	sort.Slice(all, func(i, j int) bool { return all[i].n.At < all[j].n.At })
	out := []map[string]any{}
	for _, it := range all {
		if it.n.T > e.lastClock && len(out) < limit && it.n.Short != "" && (allowed == nil || allowed(noteCat(it.n.Kind, it.kind))) { // still ahead
			out = append(out, map[string]any{"in": max(0, it.n.At-e.lastClock), "t": it.n.T, "short": it.n.Short, "kind": it.kind,
				"cat": noteCat(it.n.Kind, it.kind), "said": it.n.At <= e.lastClock})
		}
	}
	return out
}

// Tip is a situational hint from tips.json.
type Tip struct {
	ID         string   `json:"id"`
	Text       string   `json:"text"`
	Enemy      []string `json:"enemy,omitempty"`
	EnemyRoles []int    `json:"enemy_roles,omitempty"`
	Hero       []string `json:"hero,omitempty"`
	Roles      []int    `json:"roles,omitempty"`
	At         *int     `json:"at,omitempty"`
	AtFrom     string   `json:"at_from,omitempty"` // "general:first_tower" or "item:manta": take the time from the parsed data
	Offset     int      `json:"offset,omitempty"`  // seconds added to the at_from time
	Night      bool     `json:"night,omitempty"`
	After      int      `json:"after,omitempty"`
}

// matches reports whether the tip applies to this role / hero / enemy lineup, and returns its text.
func (t Tip) matches(e *Engine, hero string) (string, bool) {
	if !(Rule{Roles: t.Roles}).forRole(e.Role) {
		return "", false
	}
	if len(t.Hero) > 0 && !containsStr(t.Hero, strings.TrimPrefix(hero, "npc_dota_hero_")) {
		return "", false
	}
	text := t.Text
	if len(t.Enemy) > 0 {
		var names []string
		for _, k := range e.Enemies {
			if containsStr(t.Enemy, k) && (len(t.EnemyRoles) == 0 || (Rule{Roles: t.EnemyRoles}).forRole(e.EnemyRoles[k])) {
				n := e.EnemyNames[k]
				if n == "" {
					n = k
				}
				names = append(names, n)
			}
		}
		if len(names) == 0 {
			return "", false
		}
		text = strings.ReplaceAll(text, "{enemy}", joinNames(names))
		if len(names) > 1 { // "Riki and Weaver can go invisible", not "... has / needs"
			for _, v := range [][2]string{{" has ", " have "}, {" needs ", " need "}, {" relies ", " rely "}, {" takes ", " take "}, {" is ", " are "}} {
				text = strings.Replace(text, joinNames(names)+v[0], joinNames(names)+v[1], 1)
			}
		}
	}
	return text, true
}

func containsStr(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func joinNames(n []string) string {
	if len(n) <= 2 {
		return strings.Join(n, " and ")
	}
	return strings.Join(n[:len(n)-1], ", ") + " and " + n[len(n)-1]
}

// enemyTimer counts down something the player reported seeing (button, hotkey): an enemy ability,
// item or buyback, or a Roshan timer.
type enemyTimer struct {
	name         string
	start, ready int // game clock
	lead         int // announce this many seconds before ready (0 = no early warning)
	soon, done   string
	warned       bool
}

// Skill is one ability from abilities.json.
type Skill struct {
	ID   string    `json:"id"`
	Name string    `json:"name"`
	CD   []float64 `json:"cd"`
	Ult  bool      `json:"ult"`
	Big  bool      `json:"big"`
}

// AssumedCooldown picks a cooldown for an enemy ability whose level we cannot see: the level a hero
// typically has at this game time, so the estimate errs towards "back sooner".
func (k Skill) AssumedCooldown(clock int) int {
	if len(k.CD) == 0 {
		return 0
	}
	lvl := 0
	switch {
	case len(k.CD) == 3: // ultimate: levels 6 / 12 / 18
		lvl = min(2, max(0, clock/720))
	case len(k.CD) > 1: // basic ability: maxed around 8-10 minutes
		lvl = min(len(k.CD)-1, max(0, clock/150))
	}
	return int(k.CD[lvl] + 0.5)
}

// Cast starts (or restarts) the countdown for an enemy ability or item at the current game time.
func (e *Engine) Cast(k Skill) {
	cd := k.AssumedCooldown(e.lastClock)
	lead := 0
	if cd > 30 {
		lead = 15
	}
	e.Start(k.ID, k.Name, cd, lead, k.Name+" could be back in 15 seconds", k.Name+" could be ready again")
}

// Start begins a countdown of `seconds` game seconds; soon is spoken `lead` seconds before the end, done at the end.
func (e *Engine) Start(id, name string, seconds, lead int, soon, done string) {
	if e.enemy == nil {
		e.enemy = map[string]*enemyTimer{}
	}
	e.enemy[id] = &enemyTimer{name: name, start: e.lastClock, ready: e.lastClock + seconds, lead: lead, soon: soon, done: done}
}

// RoshanKilled starts the Aegis and respawn timers. Aegis lasts 5:00. Roshan respawns 8:00-11:00 after
// the first kill; since 7.42 each kill shortens that by a minute, down to 5:00-8:00.
func (e *Engine) RoshanKilled() {
	cut := min(e.roshKills, 3) * 60
	e.roshKills++
	e.Start("aegis", "Aegis", 300, 30, "Aegis expires in 30 seconds", "Aegis has expired")
	e.Start("rosh_min", "Roshan earliest", 480-cut, 0, "", "Roshan can respawn from now")
	e.Start("rosh_max", "Roshan latest", 660-cut, 30, "Roshan is up within 30 seconds", "Roshan is up")
}

// RoshanUndo cancels the Roshan timers after a mis-click.
func (e *Engine) RoshanUndo() {
	e.Refreshed([]string{"aegis", "rosh_min", "rosh_max"})
	e.roshKills = max(0, e.roshKills-1)
}

// TormentorKilled starts the 10:00 respawn timer.
func (e *Engine) TormentorKilled() {
	e.Start("tormentor", "Tormentor", 600, 30, "Tormentor respawns in 30 seconds", "Tormentor is back")
}

// Refreshed clears every running timer of one enemy hero (they used Refresher).
func (e *Engine) Refreshed(ids []string) {
	for _, id := range ids {
		delete(e.enemy, id)
	}
}

func (e *Engine) Cancel(id string) { delete(e.enemy, id) }

// EnemyTimers returns seconds left and total per tracked ability id.
func (e *Engine) EnemyTimers() map[string][2]int {
	out := map[string][2]int{}
	for id, t := range e.enemy {
		out[id] = [2]int{max(0, t.ready-e.lastClock), t.ready - t.start}
	}
	return out
}

// Cooldown is one of the player's own long cooldowns, for the overlay.
type Cooldown struct {
	Name    string `json:"name"`
	Label   string `json:"label"`
	Seconds int    `json:"seconds"`
	Ult     bool   `json:"ult"`
}

// Items worth showing a countdown for (the feed reports every item's cooldown).
var bigItems = map[string]bool{
	"item_black_king_bar": true, "item_blink": true, "item_overwhelming_blink": true, "item_swift_blink": true, "item_arcane_blink": true,
	"item_refresher": true, "item_hand_of_midas": true, "item_sphere": true, "item_sheepstick": true, "item_shivas_guard": true,
	"item_satanic": true, "item_aeon_disk": true, "item_manta": true, "item_lotus_orb": true, "item_glimmer_cape": true,
	"item_force_staff": true, "item_cyclone": true, "item_wind_waker": true, "item_guardian_greaves": true, "item_mekansm": true,
	"item_tpscroll": true, "item_pipe": true, "item_crimson_guard": true, "item_nullifier": true, "item_abyssal_blade": true, "item_orchid": true, "item_bloodthorn": true,
}

func pretty(name, hero string) string {
	if name == "item_tpscroll" {
		return "TP Scroll"
	}
	n := strings.TrimPrefix(name, "item_")
	if h := strings.TrimPrefix(hero, "npc_dota_hero_"); h != "" {
		n = strings.TrimPrefix(n, h+"_")
	}
	words := strings.Fields(strings.ReplaceAll(n, "_", " "))
	for i, w := range words {
		words[i] = strings.ToUpper(w[:1]) + w[1:]
	}
	return strings.Join(words, " ")
}

// Heroes with reliable invisibility: supports are nagged to carry detection against them.
var invisHeroes = map[string]bool{"riki": true, "bounty_hunter": true, "clinkz": true, "weaver": true, "nyx_assassin": true, "templar_assassin": true}

// Owned returns the item keys (without "item_") the player holds in inventory, backpack and stash.
func Owned(s *Snapshot) map[string]bool {
	out := map[string]bool{}
	for slot, it := range s.Items {
		if strings.HasPrefix(slot, "slot") || strings.HasPrefix(slot, "stash") {
			if n := strings.TrimPrefix(it.Name, "item_"); n != "" && n != "empty" {
				out[n] = true
			}
		}
	}
	return out
}

// Cooldowns lists the player's ultimate and big items, ultimate first, then longest remaining.
func Cooldowns(s *Snapshot) []Cooldown {
	hero := ""
	if s.Hero != nil {
		hero = s.Hero.Name
	}
	out := []Cooldown{}
	for _, a := range s.Abilities {
		if a.Ultimate && !a.Passive && a.Level > 0 {
			out = append(out, Cooldown{a.Name, pretty(a.Name, hero), a.Cooldown, true})
		}
	}
	for slot, it := range s.Items {
		if it.Name == "item_tpscroll" && it.Cooldown == 0 { // the TP scroll only matters while it is on cooldown
			continue
		}
		if bigItems[it.Name] && (strings.HasPrefix(slot, "slot") || strings.HasPrefix(slot, "neutral") || strings.HasPrefix(slot, "teleport")) {
			out = append(out, Cooldown{it.Name, pretty(it.Name, ""), it.Cooldown, false})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Ult != out[j].Ult {
			return out[i].Ult
		}
		if out[i].Seconds != out[j].Seconds {
			return out[i].Seconds > out[j].Seconds
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func (e *Engine) reset(match string) {
	e.match, e.fired, e.towers, e.wardCD, e.wasAlive, e.started = match, map[string]int{}, nil, -1, true, true
	e.cds, e.midasIdle, e.enemy = nil, -1, nil
	e.wasDay, e.queue, e.lastTip, e.roshKills = nil, nil, -1000, 0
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
	say := func(id, kind, text string) {
		cat := alertCat[id]
		if cat == "" {
			cat = "timers" // rules.json reminders
		}
		if id == "timer_soon" || id == "timer_done" {
			if strings.Contains(text, "Aegis") || strings.Contains(text, "Roshan") || strings.Contains(text, "Tormentor") {
				cat = "objectives"
			}
		}
		out = append(out, Alert{ID: id, Clock: clock, Text: text, Kind: kind, Cat: cat})
	}

	for _, r := range e.Rules {
		if !r.forRole(e.Role) || (r.ID == "night" && s.Map.Daytime != nil) { // real day/night beats the timed guess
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

	// enemy abilities the player reported
	ids := make([]string, 0, len(e.enemy))
	for id := range e.enemy {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		t := e.enemy[id]
		switch left := t.ready - clock; {
		case left <= 0:
			say("timer_done", "enemy", t.done)
			delete(e.enemy, id)
		case t.lead > 0 && left <= t.lead && !t.warned:
			t.warned = true
			say("timer_soon", "enemy", t.soon)
		}
	}

	// situational tips: queued, then spoken one at a time so they never pile up
	hero := ""
	if s.Hero != nil {
		hero = s.Hero.Name
	}
	tipLine := func(key, cat, short, text string) {
		if e.once("tip:"+key, clock, 0) {
			e.queue = append(e.queue, Alert{ID: "tip", Kind: "tip", Text: text, Short: short, Cat: cat})
		}
	}
	tip := func(key, text string) { // hand-written and general tips; a few belong to other categories
		cat := "tips"
		switch {
		case strings.HasPrefix(key, "roshan_window"), strings.HasPrefix(key, "tormentor_window"):
			cat = "objectives"
		case strings.HasPrefix(key, "lh@"), key == "losing_lane", strings.HasPrefix(key, "stack_own"), strings.HasPrefix(key, "rune6"):
			cat = "own"
		case strings.HasPrefix(key, "counter:"):
			cat = "counters"
		}
		tipLine(key, cat, "", text)
	}
	night := false
	if s.Map.Daytime != nil {
		night = e.wasDay != nil && *e.wasDay && !*s.Map.Daytime
		d := *s.Map.Daytime
		e.wasDay = &d
	}
	for _, t := range e.Tips {
		text, ok := t.matches(e, hero)
		switch {
		case !ok:
		case t.Night:
			if night && clock >= t.After {
				tip(fmt.Sprintf("%s@%d", t.ID, clock/300), text)
			}
		case t.At != nil:
			if clock >= *t.At && clock < *t.At+20 {
				tip(t.ID, text)
			}
		case len(e.Enemies) > 0 && clock < 1500: // lineup tips: once the enemies are known
			tip(t.ID, text)
		}
	}
	// utilities: detection against invisible enemies, and a smoke in the bag at nightfall
	if owned := Owned(s); len(s.Items) > 0 {
		var hidden []string
		for _, k := range e.Enemies {
			if invisHeroes[k] {
				hidden = append(hidden, e.EnemyNames[k])
			}
		}
		if support && len(hidden) > 0 && clock >= 480 && alive && !owned["dust"] && !owned["ward_sentry"] && !owned["ward_dispenser"] && !owned["gem"] {
			if e.once("no_detection", clock, 240) {
				say("no_detection", "state", "No detection in your inventory, and "+joinNames(hidden)+" can go invisible")
			}
		}
		if night && owned["smoke_of_deceit"] && clock >= 300 {
			tip(fmt.Sprintf("smoke_held@%d", clock/300), "You are holding a Smoke of Deceit. Night is the time to use it")
		}
	}
	// counter items: what high-level players buy against each enemy
	for _, k := range e.Enemies {
		for i, n := range e.Counters[k] {
			if clock >= n.At && clock < n.At+20 {
				tip(fmt.Sprintf("counter:%s:%d", k, i), n.Text)
			}
		}
	}

	// learned notes: what high-level games show about each enemy hero and about your own
	for _, k := range e.Enemies {
		notes, _ := e.Profiles[k].notesFor(e.EnemyRoles[k])
		for i, n := range notes {
			if clock >= n.At && clock < n.At+20 {
				tipLine(fmt.Sprintf("enemy:%s:%d:%d", k, e.EnemyRoles[k], i), noteCat(n.Kind, "enemy"), n.Short, n.Text)
			}
		}
	}
	for _, k := range e.Allies {
		for i, n := range e.Profiles[k].Ally {
			if clock >= n.At && clock < n.At+20 {
				tipLine(fmt.Sprintf("ally:%s:%d", k, i), "allies", n.Short, n.Text)
			}
		}
	}
	_, mine := e.Profiles[strings.TrimPrefix(hero, "npc_dota_hero_")].notesFor(e.Role)
	for i, n := range mine {
		if clock >= n.At && clock < n.At+20 && (e.OwnSkip == nil || !e.OwnSkip(n)) {
			tipLine(fmt.Sprintf("own:%d:%d", e.Role, i), "own", n.Short, n.Text)
		}
	}
	if support && e.FirstSmoke > 60 && clock >= e.FirstSmoke-60 && clock < e.FirstSmoke-40 {
		tip("first_smoke", fmt.Sprintf("High-level teams use their first smoke around %s. Do you have one ready?", clockStr(e.FirstSmoke)))
	}

	// losing the lane: far behind the usual last hits for the role at 5:00, or two early deaths
	if s.Player != nil && clock >= 300 && clock < 480 {
		behind := false
		if want := e.Bench[fmt.Sprint(e.Role)]["5"]; s.Player.LastHits != nil && e.Role <= 3 && want > 0 && *s.Player.LastHits*100 < want*65 {
			behind = true
		}
		if s.Player.Deaths != nil && *s.Player.Deaths >= 2 {
			behind = true
		}
		if behind {
			if support {
				tip("losing_lane", "Your lane is behind. Pull the small camp so the wave comes back to your tower, and stack a camp for your core")
			} else {
				tip("losing_lane", "You are behind in lane. Let the wave come to your tower and farm there; ask your support to pull, or farm a stacked camp instead of fighting")
			}
		}
	}

	// last-hit check against pro and top-bracket games, for cores
	if s.Player != nil && s.Player.LastHits != nil && e.Role <= 3 && clock%300 < 10 && clock >= 300 && clock <= 1200 {
		minute := clock / 60
		if want := e.Bench[fmt.Sprint(e.Role)][fmt.Sprint(minute)]; want > 0 {
			lh := *s.Player.LastHits
			verdict := "on pace with"
			if lh*100 < want*85 {
				verdict = "behind"
			} else if lh*100 > want*115 {
				verdict = "ahead of"
			}
			tip(fmt.Sprintf("lh@%d", minute), fmt.Sprintf("%d last hits at %d minutes: %s high-level players in your role, who average %d", lh, minute, verdict, want))
		}
	}
	if len(e.queue) > 0 && clock-e.lastTip >= 12 && len(out) == 0 {
		a := e.queue[0]
		a.Clock = clock
		e.queue, e.lastTip = e.queue[1:], clock
		out = append(out, a)
	}

	// own cooldowns: say when the ultimate or a big item comes back, and nag about an idle Midas
	now := map[string]int{}
	for _, c := range Cooldowns(s) {
		now[c.Name] = c.Seconds
		if prev, seen := e.cds[c.Name]; seen && prev > 0 && c.Seconds == 0 && alive && c.Ult {
			say("ready", "state", c.Label+" ready")
		}
	}
	e.cds = now
	if cd, has := now["item_hand_of_midas"]; has && cd == 0 && alive {
		if e.midasIdle < 0 {
			e.midasIdle = clock
		} else if clock-e.midasIdle >= 20 && e.once("midas", clock, 60) {
			say("midas", "state", "Midas is ready, use it")
		}
	} else {
		e.midasIdle = -1
	}

	// death
	if !alive && e.wasAlive && clock > 0 && s.Hero != nil && s.Hero.RespawnSeconds > 0 {
		say("death", "state", fmt.Sprintf("Respawn in %d seconds. Check the map and plan your next move", s.Hero.RespawnSeconds))
	}
	e.wasAlive = alive
	return out
}
