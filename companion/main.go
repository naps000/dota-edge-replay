// DOTA EDGE Companion: a small local program that listens to Dota 2's official Game State Integration feed
// and shows / speaks role-based reminders (runes, lotus pools, Tormentor, lost towers, TP scroll, buyback).
//
// It never reads or modifies the game. Dota itself sends the data to http://127.0.0.1:<port>/gsi because of a
// config file in the game's cfg/gamestate_integration folder, which `-install` writes.
//
//	companion              start, open the widget in the browser
//	companion -install     write the config file into the Dota 2 folder (use -dota "<path>" if it is not found)
//	companion -simulate    play a fake match at 20x speed to try the widget without Dota
package main

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed web/index.html
var indexHTML []byte

//go:embed web/overlay.html
var overlayHTML []byte

// Alegreya Sans (SIL Open Font License), the closest open typeface to the game's own interface font.
//
//go:embed web/fonts
var fontFiles embed.FS

//go:embed abilities.json
var abilitiesJSON []byte

//go:embed tips.json
var tipsJSON []byte

//go:embed profiles.json
var profilesJSON []byte

//go:embed builds.json
var buildsJSON []byte

//go:embed guides.json
var guidesJSON []byte

//go:embed draft.json
var draftJSON []byte

// Small pictures of every hero's top-bar portrait, for reading the lineups from a screenshot (tools/gen_scan.py).
//
//go:embed scan.json
var scanJSON []byte

//go:embed benchmarks.json
var benchJSON []byte

//go:embed rules.json
var defaultRules []byte

type config struct {
	Token string `json:"token"`
	Role  int    `json:"role"`
	// Overlay appearance and behaviour, changed from the overlay's settings panel.
	Scale   float64 `json:"scale"`   // 0.6 - 1.8
	Opacity float64 `json:"opacity"` // 0.25 - 1
	Unlock  bool    `json:"unlock"`  // true: buttons are always clickable; false: only in interact mode
	Voice   *bool   `json:"voice"`   // spoken reminders (default on)
	Feed    *bool   `json:"feed"`    // the one-line "coming up" list of hero notes (default on)
	Scan    *bool   `json:"scan"`    // read the hero lineups from the screen when the game starts (default on)
	// Guidance level: "full", "some", "custom" (Cats decides) or "notes" (silent, coming-up list only).
	Level string          `json:"level"`
	Cats  map[string]bool `json:"cats"`
	// Hotkeys by action, as Electron accelerators ("Control+Alt+R"). "ult" and "buyback" are modifier
	// prefixes: the overlay adds +1 … +5 for the five enemies.
	Hotkeys map[string]string `json:"hotkeys"`
}

var defaultHotkeys = map[string]string{
	"settings": "Control+Alt+Space", "toggle": "Control+Shift+O", "mute": "Control+Shift+M", "enemies": "Control+Alt+E",
	"draft": "Control+Alt+D", "guide": "Control+Alt+G", "roshan": "Control+Alt+R", "tormentor": "Control+Alt+T", "ult": "Control+Alt", "buyback": "Control+Alt+Shift",
}

var hotkeyPattern = regexp.MustCompile(`^(Control|Alt|Shift)(\+(Control|Alt|Shift))*(\+([A-Z0-9]|F[0-9]{1,2}|Space|Tab|[\[\];',./\\=-]|` + "`" + `))?$`)

// validHotkey accepts combinations that include Control or Alt, so a bare key can never be taken from the game.
func validHotkey(action, v string) bool {
	if _, known := defaultHotkeys[action]; !known || !hotkeyPattern.MatchString(v) || !(strings.Contains(v, "Control") || strings.Contains(v, "Alt")) {
		return false
	}
	last := v[strings.LastIndex(v, "+")+1:]
	isMod := last == "Control" || last == "Alt" || last == "Shift"
	if action == "ult" || action == "buyback" {
		return isMod // prefix only
	}
	return !isMod
}

func clamp(v, lo, hi, def float64) float64 {
	if v == 0 {
		return def
	}
	return max(lo, min(hi, v))
}

type server struct {
	mu          sync.Mutex
	cfg         config
	cfgPath     string
	engine      *Engine
	clock       int
	state       string
	hero        string
	lastSeen    time.Time
	cds         []Cooldown
	dataMatches int                   // replays behind the learned hero notes
	heroes      map[string]HeroSkills // abilities.json
	enemies     []string              // hero keys the player picked for this match
	items       map[string]Item       // abilities.json: trackable enemy items
	carried     map[string][]string   // enemy hero -> item keys the player added
	roles       map[string]int        // enemy hero -> position 1-5
	roleSet     bool                  // the player's own role was chosen (by them or from their hero) this match
	builds      Builds
	owned       map[string]bool // items the player holds, from the last snapshot
	gold        int
	buyback     *int            // gold missing for buyback (<= 0 = available), nil before 20:00 or when unknown
	announced   map[string]bool // "you can afford X" already said this match
	draft       Draft
	allies      []string // teammates' heroes, clicked in during the draft
	bans        []string
	want        string    // the hero the player intends to pick
	draftOpen   bool      // draft panel forced open with the hotkey
	draftSince  time.Time // when hero selection began
	guides      map[string]Guide
	match       string
	subs        map[chan []byte]bool
	dump        io.Writer
}

// HeroSkills is one hero's entry in abilities.json.
type HeroSkills struct {
	Name   string  `json:"name"`
	Skills []Skill `json:"skills"`
}

// Item is a trackable enemy item from abilities.json.
type Item struct {
	Name string  `json:"name"`
	CD   float64 `json:"cd"`
}

const buybackCooldown = 480

func loadHeroes() (map[string]HeroSkills, map[string]Item) {
	var f struct {
		Heroes map[string]HeroSkills `json:"heroes"`
		Items  map[string]Item       `json:"items"`
	}
	if err := json.Unmarshal(abilitiesJSON, &f); err != nil {
		log.Fatalf("abilities.json: %v", err)
	}
	return f.Heroes, f.Items
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// trackables lists everything with a button for one enemy: big skills, added items, then buyback.
// Item and buyback ids carry the hero ("item_black_king_bar:enigma", "buyback:enigma") so each enemy has its own timer.
func (s *server) trackables(hero string) []map[string]any {
	out := []map[string]any{}
	for _, k := range s.heroes[hero].Skills {
		if k.Big {
			out = append(out, map[string]any{"id": k.ID, "kind": "skill", "icon": k.ID, "name": k.Name, "ult": k.Ult, "cd": k.AssumedCooldown(s.clock)})
		}
	}
	for _, it := range s.carried[hero] {
		out = append(out, map[string]any{"id": "item_" + it + ":" + hero, "kind": "item", "icon": "item_" + it, "name": s.items[it].Name, "cd": int(s.items[it].CD)})
	}
	return append(out, map[string]any{"id": "buyback:" + hero, "kind": "buyback", "name": "Buyback", "cd": buybackCooldown})
}

// guessRoles gives the five enemies distinct positions, choosing the assignment that best fits how often
// each hero is played in each position in high-level games.
func (s *server) guessRoles() {
	n := len(s.enemies)
	best, bestScore := []int{1, 2, 3, 4, 5}, -1.0
	perm := []int{1, 2, 3, 4, 5}
	var walk func(i int)
	walk = func(i int) {
		if i == 5 {
			score := 0.0
			for k := 0; k < n; k++ {
				score += s.engine.Profiles[s.enemies[k]].RoleShare[fmt.Sprint(perm[k])]
			}
			if score > bestScore {
				bestScore, best = score, append([]int{}, perm...)
			}
			return
		}
		for j := i; j < 5; j++ {
			perm[i], perm[j] = perm[j], perm[i]
			walk(i + 1)
			perm[i], perm[j] = perm[j], perm[i]
		}
	}
	walk(0)
	s.roles = map[string]int{}
	for k := 0; k < n; k++ {
		s.roles[s.enemies[k]] = best[k]
	}
}

// allowed reports whether alerts of a category pop up and are spoken at the current guidance level.
func (s *server) allowed(cat string) bool {
	if s.cfg.Level == "custom" {
		return s.cfg.Cats[cat]
	}
	return contains(Levels[s.cfg.Level], cat)
}

// enemyView is what the widgets draw: each picked enemy with its buttons and any running countdown.
func (s *server) enemyView() []map[string]any {
	timers := s.engine.EnemyTimers()
	out := []map[string]any{}
	for _, key := range s.enemies {
		ts := s.trackables(key)
		for _, m := range ts {
			if t, ok := timers[m["id"].(string)]; ok {
				m["left"], m["total"] = t[0], t[1]
			}
		}
		out = append(out, map[string]any{"hero": key, "name": s.heroes[key].Name, "role": s.roles[key], "skills": ts, "items": s.carried[key]})
	}
	return out
}

// globalTimers are the running timers that belong to no enemy (Roshan, Aegis).
func (s *server) globalTimers() []map[string]any {
	out := []map[string]any{}
	t := s.engine.EnemyTimers()
	for _, g := range [][2]string{{"aegis", "Aegis expires"}, {"rosh_min", "Roshan earliest"}, {"rosh_max", "Roshan latest"}, {"tormentor", "Tormentor back"}} {
		if v, ok := t[g[0]]; ok {
			out = append(out, map[string]any{"id": g[0], "label": g[1], "left": v[0]})
		}
	}
	return out
}

// start begins the countdown for one trackable id of a picked enemy. ok=false if the id is unknown.
func (s *server) start(id string) bool {
	for _, hero := range s.enemies {
		for _, m := range s.trackables(hero) {
			if m["id"] != id {
				continue
			}
			who, name, cd := s.heroes[hero].Name, m["name"].(string), m["cd"].(int)
			switch m["kind"] {
			case "skill":
				for _, k := range s.heroes[hero].Skills {
					if k.ID == id {
						s.engine.Cast(k)
					}
				}
			case "buyback":
				s.engine.Start(id, who+" buyback", cd, 30, who+" has buyback again in 30 seconds", who+" has buyback again")
			default:
				if id == "item_refresher:"+hero { // Refresher resets that hero's other cooldowns
					var ids []string
					for _, o := range s.trackables(hero) {
						if o["kind"] != "buyback" && o["id"] != id {
							ids = append(ids, o["id"].(string))
						}
					}
					s.engine.Refreshed(ids)
				}
				s.engine.Cast(Skill{ID: id, Name: who + " " + name, CD: []float64{float64(cd)}})
			}
			return true
		}
	}
	return false
}

func loadConfig() (config, string) {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	path := filepath.Join(dir, "dota-edge", "companion.json")
	c := config{Role: 5}
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	if c.Token == "" {
		b := make([]byte, 16)
		_, _ = rand.Read(b)
		c.Token = hex.EncodeToString(b)
	}
	if c.Role < 1 || c.Role > 5 {
		c.Role = 5
	}
	c.Scale, c.Opacity = clamp(c.Scale, 0.6, 1.8, 1), clamp(c.Opacity, 0.25, 1, 1)
	if _, ok := Levels[c.Level]; !ok && c.Level != "custom" {
		c.Level = "full"
	}
	if c.Cats == nil { // a custom choice starts from the "some" preset
		c.Cats = map[string]bool{}
		for _, k := range Levels["some"] {
			c.Cats[k] = true
		}
	}
	keys := map[string]string{}
	for action, def := range defaultHotkeys {
		keys[action] = def
		if v := c.Hotkeys[action]; validHotkey(action, v) {
			keys[action] = v
		}
	}
	c.Hotkeys = keys
	return c, path
}

func (s *server) saveConfig() {
	_ = os.MkdirAll(filepath.Dir(s.cfgPath), 0o755)
	b, _ := json.MarshalIndent(s.cfg, "", " ")
	_ = os.WriteFile(s.cfgPath, b, 0o600)
}

// override returns the user's copy of a data file (next to the program or in the working directory), else the built-in one.
func override(name string, builtin []byte) []byte {
	exe, _ := os.Executable()
	for _, p := range []string{name, filepath.Join(filepath.Dir(exe), name)} {
		if b, err := os.ReadFile(p); err == nil {
			log.Printf("using %s", p)
			return b
		}
	}
	return builtin
}

func loadRules() []Rule {
	var f struct {
		Rules []Rule `json:"rules"`
	}
	if err := json.Unmarshal(override("rules.json", defaultRules), &f); err != nil {
		log.Fatalf("rules.json: %v", err)
	}
	return f.Rules
}

// loadTips reads tips.json and resolves data-driven times: a tip with at_from fires at the usual time of that
// event or item purchase in the parsed high-level games (general), shifted by its offset.
func loadTips(general map[string]int) []Tip {
	var f struct {
		Tips []Tip `json:"tips"`
	}
	if err := json.Unmarshal(override("tips.json", tipsJSON), &f); err != nil {
		log.Fatalf("tips.json: %v", err)
	}
	for i := range f.Tips {
		t := &f.Tips[i]
		if usual, ok := general[t.AtFrom]; ok && t.AtFrom != "" {
			at := max(0, usual+t.Offset)
			t.At = &at
			t.Text = strings.ReplaceAll(t.Text, "{t}", clockStr(usual))
		} else if strings.Contains(t.Text, "{t}") { // no data for it: drop the sentence that quotes a time
			t.Text = strings.TrimSpace(strings.Split(t.Text, "{t}")[0])
		}
	}
	return f.Tips
}

// Builds is builds.json: item names and costs, component lists, the usual build per hero and position,
// and counter items per enemy hero.
type Builds struct {
	Items map[string]struct {
		Name string `json:"name"`
		Cost int    `json:"cost"`
	} `json:"items"`
	Components map[string][]string `json:"components"`
	Builds     map[string]map[string]struct {
		Games int `json:"games"`
		Items []struct {
			Item string  `json:"item"`
			T    int     `json:"t"`
			Rate float64 `json:"rate"`
		} `json:"items"`
	} `json:"builds"`
	Counters map[string][]struct {
		Item   string  `json:"item"`
		Lift   float64 `json:"lift"`
		Bought int     `json:"bought"`
		Games  int     `json:"games"`
		T      int     `json:"t"`
	} `json:"counters"`
}

// has reports whether the player owns the item or something built from it.
func (b Builds) has(owned map[string]bool, item string) bool {
	if owned[item] {
		return true
	}
	for o := range owned {
		if contains(b.Components[o], item) {
			return true
		}
	}
	return false
}

// A hero wears one pair of upgraded boots. Greaves and Boots of Bearing are built from one of these, so has() covers them.
var bootChoices = []string{"phase_boots", "power_treads", "arcane_boots", "tranquil_boots"}

// otherBoots reports whether item is a pair of boots the player will not buy, because they already wear a different pair.
func (b Builds) otherBoots(owned map[string]bool, item string) bool {
	if !contains(bootChoices, item) || b.has(owned, item) {
		return false
	}
	for _, c := range bootChoices {
		if b.has(owned, c) {
			return true
		}
	}
	return false
}

// ownNoteDone reports whether a pace note for the player's own item no longer applies:
// the item is already bought, or it is a pair of boots and the player chose another pair.
func (s *server) ownNoteDone(n Note) bool {
	if n.Kind != "own_item" || s.owned == nil {
		return false
	}
	label, _, ok := strings.Cut(strings.TrimPrefix(n.Short, "You: "), " by ")
	if !ok {
		return false
	}
	for key, it := range s.builds.Items {
		if it.Name == label {
			return s.builds.has(s.owned, key) || s.builds.otherBoots(s.owned, key)
		}
	}
	return false
}

// buildView is the usual build for the player's hero and role with what is done, and the next item with the gold still needed.
func (s *server) buildView() map[string]any {
	hero := strings.TrimPrefix(s.hero, "npc_dota_hero_")
	b, ok := s.builds.Builds[hero][fmt.Sprint(s.cfg.Role)]
	if !ok {
		if p, found := s.engine.Profiles[hero]; found {
			b, ok = s.builds.Builds[hero][fmt.Sprint(p.Position)]
		}
	}
	if !ok || s.owned == nil {
		return nil
	}
	items := []map[string]any{}
	var next map[string]any
	boots := "" // only one pair of boots belongs in a build: the one worn, else the most bought
	best, worn := 0.0, false
	for _, it := range b.Items {
		if !contains(bootChoices, it.Item) {
			continue
		}
		if has := s.builds.has(s.owned, it.Item); has && !worn || has == worn && it.Rate > best {
			boots, best, worn = it.Item, it.Rate, has
		}
	}
	for _, it := range b.Items {
		if contains(bootChoices, it.Item) && (it.Item != boots || s.builds.otherBoots(s.owned, it.Item)) {
			continue
		}
		done := s.builds.has(s.owned, it.Item)
		m := map[string]any{"item": it.Item, "name": s.builds.Items[it.Item].Name, "t": it.T, "done": done}
		if !done && next == nil {
			need := s.builds.Items[it.Item].Cost
			for o := range s.owned { // components already bought count towards it
				if contains(s.builds.Components[it.Item], o) {
					need -= s.builds.Items[o].Cost
				}
			}
			next = map[string]any{"item": it.Item, "name": s.builds.Items[it.Item].Name, "need": max(0, need-s.gold), "cost": max(0, need)}
		}
		items = append(items, m)
	}
	return map[string]any{"games": b.Games, "items": items, "next": next}
}

// Guide is one hero's entry in guides.json: lines for playing against, with and as the hero, per position.
type Guide struct {
	Name     string `json:"name"`
	MainRole int    `json:"main_role"`
	Roles    map[string]struct {
		Games   int      `json:"games"`
		Against []string `json:"against"`
		With    []string `json:"with"`
		Playing []string `json:"playing"`
	} `json:"roles"`
}

// guideFor returns the lines of one kind ("against", "with", "playing") for a hero in a position,
// falling back to the hero's main position when that one has no guide.
func (s *server) guideFor(hero string, role int, kind string) map[string]any {
	g, ok := s.guides[hero]
	if !ok {
		return nil
	}
	r, ok := g.Roles[fmt.Sprint(role)]
	if !ok {
		role = g.MainRole
		r = g.Roles[fmt.Sprint(role)]
	}
	lines := map[string][]string{"against": r.Against, "with": r.With, "playing": r.Playing}[kind]
	return map[string]any{"hero": hero, "name": g.Name, "role": role, "kind": kind, "lines": lines}
}

// Draft is draft.json: hero strength, counters and synergies from top-bracket ranked All Pick.
type Draft struct {
	Matches int      `json:"matches"`
	Order   []string `json:"order"`
	Heroes  map[string]struct {
		Games int     `json:"games"`
		Pick  float64 `json:"pick"`
		Win   float64 `json:"win"`
	} `json:"heroes"`
	Vs   [][]int `json:"vs"`   // tenths of a point: Vs[a][b] > 0 means a counters b
	With [][]int `json:"with"` // tenths of a point: With[a][b] > 0 means a and b do well together
	idx  map[string]int
}

func (d *Draft) adv(m [][]int, a, b string) float64 {
	i, ok1 := d.idx[a]
	j, ok2 := d.idx[b]
	if !ok1 || !ok2 || i >= len(m) || j >= len(m[i]) {
		return 0
	}
	return float64(m[i][j]) / 10
}

type suggestion struct {
	Hero   string  `json:"hero"`
	Name   string  `json:"name"`
	Score  float64 `json:"score"`
	Reason string  `json:"reason"`
}

// draftView lists what was clicked in and suggests bans and picks for ranked All Pick.
//
// Bans: heroes that are strong and popular this patch, plus heroes that counter the player's intended hero or
// the allies already picked. Picks: heroes commonly played in the player's position, scored by overall strength,
// advantage against the enemy picks and synergy with the allies.
func (s *server) draftView() map[string]any {
	d := &s.draft
	taken := map[string]bool{}
	for _, l := range [][]string{s.allies, s.enemies, s.bans} {
		for _, h := range l {
			taken[h] = true
		}
	}
	top := func(list []suggestion) []suggestion {
		sort.Slice(list, func(i, j int) bool { return list[i].Score > list[j].Score })
		return list[:min(6, len(list))]
	}
	protect := append([]string{}, s.allies...)
	if s.want != "" && !contains(protect, s.want) {
		protect = append(protect, s.want)
	}
	bans, picks := []suggestion{}, []suggestion{}
	for _, h := range d.Order {
		m, ok := d.Heroes[h]
		if !ok || taken[h] || h == s.want || m.Games < 500 {
			continue
		}
		name := s.heroes[h].Name
		meta := (m.Win-0.5)*100 + min(m.Pick, 0.25)*20 // strong, and likely to be picked
		// ban
		score, worst, worstAdv := meta, "", 0.0
		for _, p := range protect {
			a := d.adv(d.Vs, h, p)
			score += 1.5 * a
			if a > worstAdv {
				worst, worstAdv = p, a
			}
		}
		reason := fmt.Sprintf("%.1f%% win rate, in %.0f%% of games", m.Win*100, m.Pick*100)
		if worstAdv >= 2 {
			reason = fmt.Sprintf("counters %s by %.1f points; %.1f%% win rate", s.heroes[worst].Name, worstAdv, m.Win*100)
		}
		bans = append(bans, suggestion{h, name, score, reason})
		// pick, for the player's position
		if s.engine.Profiles[h].RoleShare[fmt.Sprint(s.cfg.Role)] < 0.15 {
			continue
		}
		score = (m.Win - 0.5) * 100
		var parts []string
		type edge struct {
			v    float64
			text string
		}
		var edges []edge
		for _, e := range s.enemies {
			a := d.adv(d.Vs, h, e)
			score += a
			edges = append(edges, edge{a, fmt.Sprintf("%+.1f vs %s", a, s.heroes[e].Name)})
		}
		for _, a := range s.allies {
			w := d.adv(d.With, h, a)
			score += 0.5 * w
			edges = append(edges, edge{0.5 * w, fmt.Sprintf("%+.1f with %s", w, s.heroes[a].Name)})
		}
		sort.Slice(edges, func(i, j int) bool { return edges[i].v > edges[j].v })
		for _, e := range edges[:min(2, len(edges))] {
			if e.v >= 1 {
				parts = append(parts, e.text)
			}
		}
		parts = append(parts, fmt.Sprintf("%.1f%% win rate", m.Win*100))
		picks = append(picks, suggestion{h, name, score, strings.Join(parts, ", ")})
	}
	phase := strings.TrimPrefix(s.state, "DOTA_GAMERULES_STATE_")
	return map[string]any{
		"active": s.draftOpen || phase == "HERO_SELECTION" || phase == "STRATEGY_TIME",
		"phase":  phase, "elapsed": int(time.Since(s.draftSince).Seconds()),
		"allies": s.allies, "enemies": s.enemies, "bans": s.bans, "want": s.want,
		"suggest": map[string]any{"bans": top(bans), "picks": top(picks)}, "matches": d.Matches,
	}
}

func toggleIn(list []string, h string, limit int) []string {
	if contains(list, h) {
		var keep []string
		for _, x := range list {
			if x != h {
				keep = append(keep, x)
			}
		}
		return keep
	}
	if len(list) < limit {
		return append(list, h)
	}
	return list
}

// loadProfiles returns the hero profiles, the number of replays behind them, and the general timings
// ("general:first_tower", "item:manta", ...) that tips refer to.
func loadProfiles() (map[string]Profile, int, map[string]int) {
	var f struct {
		Matches int                        `json:"matches"`
		General map[string]json.RawMessage `json:"general"`
		Heroes  map[string]Profile         `json:"heroes"`
	}
	_ = json.Unmarshal(override("profiles.json", profilesJSON), &f)
	general := map[string]int{}
	for k, raw := range f.General {
		var n int
		var items map[string]int
		if json.Unmarshal(raw, &n) == nil {
			general["general:"+k] = n
		} else if json.Unmarshal(raw, &items) == nil {
			for item, t := range items {
				general["item:"+item] = t
			}
		}
	}
	return f.Heroes, f.Matches, general
}

func loadBench() map[string]map[string]int {
	var f struct {
		LastHits map[string]map[string]int `json:"last_hits"`
	}
	_ = json.Unmarshal(benchJSON, &f)
	return f.LastHits
}

// ---- Dota folder and config file ----

func dotaCfgDirs(custom string) []string {
	const tail = "steamapps/common/dota 2 beta/game/dota/cfg"
	if custom != "" {
		// accept the Dota folder, the Steam library, or the cfg folder itself
		return []string{custom, filepath.Join(custom, "game/dota/cfg"), filepath.Join(custom, tail)}
	}
	home, _ := os.UserHomeDir()
	steam := []string{
		`C:\Program Files (x86)\Steam`, `C:\Program Files\Steam`,
		filepath.Join(home, "Library/Application Support/Steam"),
		filepath.Join(home, ".steam/steam"), filepath.Join(home, ".local/share/Steam"),
	}
	// other Steam libraries are listed in libraryfolders.vdf
	re := regexp.MustCompile(`"path"\s+"([^"]+)"`)
	for _, root := range append([]string{}, steam...) {
		if b, err := os.ReadFile(filepath.Join(root, "steamapps/libraryfolders.vdf")); err == nil {
			for _, m := range re.FindAllSubmatch(b, -1) {
				steam = append(steam, filepath.Clean(string(regexp.MustCompile(`\\\\`).ReplaceAll(m[1], []byte(`\`)))))
			}
		}
	}
	var out []string
	for _, root := range steam {
		out = append(out, filepath.Join(root, tail))
	}
	return out
}

func gsiFile(port int, token string) string {
	return fmt.Sprintf(`"DOTA EDGE Companion"
{
	"uri"       "http://127.0.0.1:%d/gsi"
	"timeout"   "5.0"
	"buffer"    "0.1"
	"throttle"  "0.5"
	"heartbeat" "10.0"
	"data"
	{
		"provider"  "1"
		"map"       "1"
		"player"    "1"
		"hero"      "1"
		"abilities" "1"
		"items"     "1"
		"buildings" "1"
	}
	"auth"
	{
		"token" "%s"
	}
}
`, port, token)
}

// install writes the config file and returns where it went.
func install(custom string, port int, token string) (string, error) {
	for _, dir := range dotaCfgDirs(custom) {
		if st, err := os.Stat(dir); err != nil || !st.IsDir() || filepath.Base(dir) != "cfg" {
			continue
		}
		target := filepath.Join(dir, "gamestate_integration", "gamestate_integration_dotaedge.cfg")
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return "", err
		}
		return target, os.WriteFile(target, []byte(gsiFile(port, token)), 0o644)
	}
	return "", fmt.Errorf("could not find the Dota 2 folder; run again with -dota \"<path to 'dota 2 beta'>\"")
}

// ---- HTTP ----

func (s *server) publish(kind string, v any) {
	b, _ := json.Marshal(map[string]any{"type": kind, "data": v})
	for ch := range s.subs {
		select {
		case ch <- b:
		default: // slow page: drop rather than block the game feed
		}
	}
}

func (s *server) status() map[string]any {
	return map[string]any{
		"clock": s.clock, "state": s.state, "match": s.match, "hero": s.hero, "role": s.cfg.Role, "cooldowns": s.cds, "enemies": s.enemyView(), "timers": s.globalTimers(),
		"settings": map[string]any{"scale": s.cfg.Scale, "opacity": s.cfg.Opacity, "unlock": s.cfg.Unlock, "voice": s.cfg.Voice == nil || *s.cfg.Voice, "feed": s.cfg.Feed == nil || *s.cfg.Feed, "scan": s.cfg.Scan == nil || *s.cfg.Scan, "hotkeys": s.cfg.Hotkeys},
		"upcoming": s.engine.Upcoming(s.hero, 5, func(cat string) bool { return s.cfg.Level == "notes" || s.allowed(cat) }),
		"guidance": map[string]any{"level": s.cfg.Level, "cats": s.cfg.Cats, "categories": Categories},
		"build":    s.buildView(), "buyback": s.buyback, "draft": s.draftView(),
		"data":      map[string]int{"heroes": len(s.engine.Profiles), "matches": s.dataMatches},
		"connected": time.Since(s.lastSeen) < 30*time.Second,
	}
}

func (s *server) handle(snap *Snapshot) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastSeen = time.Now()
	if snap.Map == nil { // in the menu
		s.state = "menu"
		s.publish("status", s.status())
		return
	}
	if snap.Map.MatchID != s.match { // a new match: forget the previous enemy lineup
		if s.match != "" {
			s.enemies, s.carried, s.roles = nil, map[string][]string{}, map[string]int{}
			s.allies, s.bans, s.want = nil, nil, ""
		}
		s.roleSet, s.announced, s.owned = false, map[string]bool{}, nil
		s.match = snap.Map.MatchID
	}
	if snap.Map.GameState == "DOTA_GAMERULES_STATE_HERO_SELECTION" && s.state != snap.Map.GameState {
		s.draftSince = time.Now() // hero selection just began: the draft panel times its steps from here
	}
	s.clock, s.state = snap.Map.Clock, snap.Map.GameState
	if s.state == "DOTA_GAMERULES_STATE_PRE_GAME" || s.state == "DOTA_GAMERULES_STATE_GAME_IN_PROGRESS" {
		s.draftOpen = false // the match has started: back to the in-game overlay
	}
	if snap.Hero != nil {
		s.hero = snap.Hero.Name
		if h := strings.TrimPrefix(s.hero, "npc_dota_hero_"); h != "" && (strings.HasSuffix(s.state, "STRATEGY_TIME") || strings.HasSuffix(s.state, "HERO_SELECTION")) {
			s.want = h // the game reports the hero the player locked in: no need to click it
		}
		// New match: start from the position this hero is usually played in; the player can change it on the overlay.
		if p, ok := s.engine.Profiles[strings.TrimPrefix(s.hero, "npc_dota_hero_")]; ok && !s.roleSet && p.Position >= 1 {
			s.roleSet = true
			if s.cfg.Role != p.Position {
				s.cfg.Role = p.Position
				s.saveConfig()
				s.publish("alert", Alert{ID: "role", Kind: "tip", Clock: s.clock, Text: fmt.Sprintf("Role set to position %d for %s. Change it on the overlay if that is wrong", p.Position, p.Name)})
			}
		}
	}
	s.cds = Cooldowns(snap)
	s.buyback = nil
	if snap.Player != nil {
		s.gold = snap.Player.Gold
		if snap.Hero != nil && snap.Hero.BuybackCost != nil && s.clock >= 1200 && snap.Hero.BuybackCooldown == 0 {
			short := *snap.Hero.BuybackCost - s.gold
			s.buyback = &short
		}
	}
	if len(snap.Items) > 0 {
		s.owned = Owned(snap)
	}
	s.engine.Role, s.engine.Enemies, s.engine.EnemyRoles, s.engine.Allies = s.cfg.Role, s.enemies, s.roles, s.allies
	alerts := s.engine.Update(snap)
	// "you can afford the next item", once per item
	if b := s.buildView(); b != nil && b["next"] != nil && len(alerts) == 0 {
		next := b["next"].(map[string]any)
		if key := next["item"].(string); next["need"].(int) == 0 && next["cost"].(int) >= 900 && !s.announced[key] && s.clock > 0 {
			s.announced[key] = true
			alerts = append(alerts, Alert{ID: "afford", Kind: "state", Clock: s.clock, Text: "You can afford " + next["name"].(string)})
		}
	}
	for _, a := range alerts {
		if a.Cat == "" {
			a.Cat = alertCat[a.ID]
		}
		if !s.allowed(a.Cat) { // not part of the chosen guidance level
			continue
		}
		log.Printf("[%s] %s", clockStr(a.Clock), a.Text)
		s.publish("alert", a)
	}
	s.publish("status", s.status())
}

func (s *server) routes(mux *http.ServeMux) {
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(indexHTML)
	})
	mux.Handle("/web/fonts/", http.FileServer(http.FS(fontFiles)))
	mux.HandleFunc("/overlay", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(overlayHTML)
	})
	mux.HandleFunc("/gsi", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if r.Method != http.MethodPost || err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		var snap Snapshot
		if err := json.Unmarshal(body, &snap); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		if snap.Auth == nil || snap.Auth.Token != s.cfg.Token {
			http.Error(w, "wrong token (run the companion with -install again)", http.StatusForbidden)
			return
		}
		if s.dump != nil {
			_, _ = s.dump.Write(append(body, '\n'))
		}
		s.handle(&snap)
	})
	mux.HandleFunc("/api/state", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": s.status(), "rules": s.engine.Rules})
	})
	mux.HandleFunc("/api/role", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Role int `json:"role"`
		}
		// Same-origin page only: a JSON POST from another site cannot be sent without a CORS preflight.
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
			json.NewDecoder(r.Body).Decode(&in) != nil || in.Role < 1 || in.Role > 5 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		s.cfg.Role, s.roleSet = in.Role, true
		s.saveConfig()
		s.publish("status", s.status())
		s.mu.Unlock()
	})
	mux.HandleFunc("/api/heroes", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(abilitiesJSON)
	})
	// jsonPost decodes a same-origin JSON POST (other sites cannot send one without a CORS preflight).
	jsonPost := func(w http.ResponseWriter, r *http.Request, v any) bool {
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(v) != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return false
		}
		return true
	}
	mux.HandleFunc("/api/enemies", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Heroes []string `json:"heroes"`
			Allies []string `json:"allies"` // optional: teammates read from the screen
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		s.enemies = nil
		for _, h := range in.Heroes {
			if _, ok := s.heroes[h]; ok && len(s.enemies) < 5 {
				s.enemies = append(s.enemies, h)
			}
		}
		if in.Allies != nil {
			s.allies = nil
			for _, h := range in.Allies {
				if _, ok := s.heroes[h]; ok && len(s.allies) < 4 && !contains(s.enemies, h) {
					s.allies = append(s.allies, h)
				}
			}
		}
		s.guessRoles()
		s.publish("status", s.status())
	})
	mux.HandleFunc("/api/scan", func(w http.ResponseWriter, r *http.Request) { // portrait pictures for the screen reader
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(scanJSON)
	})
	// {"id": "enigma_black_hole"} starts that countdown (again = cancel). {"slot": 2} is the second enemy's
	// ultimate, {"slot": 2, "buyback": true} their buyback. {"roshan": true} starts the Roshan timers.
	mux.HandleFunc("/api/cast", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			ID      string `json:"id"`
			Slot    int    `json:"slot"`
			Buyback bool   `json:"buyback"`
			Roshan  bool   `json:"roshan"`
			Torm    bool   `json:"tormentor"`
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		defer func() { s.publish("status", s.status()) }()
		if in.Roshan {
			if _, running := s.engine.EnemyTimers()["rosh_max"]; running && in.ID == "toggle" {
				s.engine.RoshanUndo()
			} else {
				s.engine.RoshanKilled()
			}
			return
		}
		if in.Torm {
			if _, running := s.engine.EnemyTimers()["tormentor"]; running && in.ID == "toggle" {
				s.engine.Cancel("tormentor")
			} else {
				s.engine.TormentorKilled()
			}
			return
		}
		hotkey := in.ID == ""
		if hotkey && in.Slot >= 1 && in.Slot <= len(s.enemies) {
			for _, m := range s.trackables(s.enemies[in.Slot-1]) {
				if (in.Buyback && m["kind"] == "buyback") || (!in.Buyback && m["kind"] == "skill" && (in.ID == "" || m["ult"] == true)) {
					in.ID = m["id"].(string)
				}
			}
		}
		if _, running := s.engine.EnemyTimers()[in.ID]; running && !hotkey { // clicking a running timer cancels it
			s.engine.Cancel(in.ID)
			return
		}
		if !s.start(in.ID) {
			http.Error(w, "not one of the picked enemies' buttons", http.StatusNotFound)
		}
	})
	// The guides that matter right now: the player's own hero (or intended pick), each enemy, each ally.
	mux.HandleFunc("/api/guide", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		out := []map[string]any{}
		add := func(g map[string]any) {
			if g != nil {
				out = append(out, g)
			}
		}
		if h := r.URL.Query().Get("hero"); h != "" { // any hero on request: all three views for its main position
			for _, kind := range []string{"against", "with", "playing"} {
				add(s.guideFor(h, 0, kind))
			}
		} else {
			me := strings.TrimPrefix(s.hero, "npc_dota_hero_")
			if me == "" {
				me = s.want
			}
			add(s.guideFor(me, s.cfg.Role, "playing"))
			for _, e := range s.enemies {
				add(s.guideFor(e, s.roles[e], "against"))
			}
			for _, a := range s.allies {
				add(s.guideFor(a, 0, "with"))
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(out)
	})
	// Draft input. {"list": "enemy"|"ally"|"ban"|"want", "hero": "riki"} toggles a hero in that list;
	// {"open": true|false} shows or hides the draft panel by hand; {"reset": true} clears everything.
	mux.HandleFunc("/api/draft", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			List, Hero string
			Open       *bool
			Reset      bool
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if in.Open != nil {
			s.draftOpen = *in.Open
		}
		if in.Reset {
			s.allies, s.bans, s.want, s.enemies, s.roles = nil, nil, "", nil, map[string]int{}
		}
		if _, ok := s.heroes[in.Hero]; ok {
			// a hero sits in one list only: clicking it again in the same list removes it
			was := map[string]bool{"enemy": contains(s.enemies, in.Hero), "ally": contains(s.allies, in.Hero), "ban": contains(s.bans, in.Hero), "want": s.want == in.Hero}
			drop := func(l []string) []string {
				if contains(l, in.Hero) {
					return toggleIn(l, in.Hero, 99)
				}
				return l
			}
			s.enemies, s.allies, s.bans = drop(s.enemies), drop(s.allies), drop(s.bans)
			if s.want == in.Hero {
				s.want = ""
			}
			if !was[in.List] {
				switch in.List {
				case "enemy":
					s.enemies = toggleIn(s.enemies, in.Hero, 5)
				case "ally":
					s.allies = toggleIn(s.allies, in.Hero, 4)
				case "ban":
					s.bans = toggleIn(s.bans, in.Hero, 16)
				case "want":
					s.want = in.Hero
				}
			}
			s.guessRoles()
		}
		s.publish("status", s.status())
	})
	// {"scale": 1.2, "opacity": 0.8, "unlock": false, "voice": true}: any subset; saved for next time.
	mux.HandleFunc("/api/settings", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Scale, Opacity            *float64
			Unlock, Voice, Feed, Scan *bool
			Level                     *string
			Cats                      map[string]bool
			Hotkeys                   map[string]string // action -> accelerator; "" or "default" restores the default
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if in.Scale != nil {
			s.cfg.Scale = clamp(*in.Scale, 0.6, 1.8, 1)
		}
		if in.Opacity != nil {
			s.cfg.Opacity = clamp(*in.Opacity, 0.25, 1, 1)
		}
		if in.Unlock != nil {
			s.cfg.Unlock = *in.Unlock
		}
		if in.Voice != nil {
			s.cfg.Voice = in.Voice
		}
		if in.Feed != nil {
			s.cfg.Feed = in.Feed
		}
		if in.Scan != nil {
			s.cfg.Scan = in.Scan
		}
		if in.Level != nil {
			if _, ok := Levels[*in.Level]; ok || *in.Level == "custom" {
				s.cfg.Level = *in.Level
			}
		}
		for k, v := range in.Cats {
			for _, c := range Categories {
				if c[0] == k {
					s.cfg.Cats[k] = v
				}
			}
		}
		for action, v := range in.Hotkeys {
			if def, ok := defaultHotkeys[action]; ok && (v == "" || v == "default") {
				s.cfg.Hotkeys[action] = def
			} else if validHotkey(action, v) {
				s.cfg.Hotkeys[action] = v
			} else {
				http.Error(w, "hotkey for "+action+" must include Control or Alt, e.g. Control+Alt+R", http.StatusBadRequest)
				return
			}
		}
		s.saveConfig()
		s.publish("status", s.status())
	})
	// {"hero": "earthshaker", "role": 4} corrects the guessed position of an enemy.
	mux.HandleFunc("/api/enemy_role", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Hero string
			Role int
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if !contains(s.enemies, in.Hero) || in.Role < 1 || in.Role > 5 {
			http.Error(w, "unknown hero or role", http.StatusNotFound)
			return
		}
		s.roles[in.Hero] = in.Role
		s.publish("status", s.status())
	})
	// {"hero": "enigma", "item": "black_king_bar"} adds that item's button to an enemy, or removes it if present.
	mux.HandleFunc("/api/enemy_item", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Hero, Item string
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if _, ok := s.items[in.Item]; !ok || !contains(s.enemies, in.Hero) {
			http.Error(w, "unknown hero or item", http.StatusNotFound)
			return
		}
		if contains(s.carried[in.Hero], in.Item) {
			var keep []string
			for _, it := range s.carried[in.Hero] {
				if it != in.Item {
					keep = append(keep, it)
				}
			}
			s.carried[in.Hero] = keep
			s.engine.Cancel("item_" + in.Item + ":" + in.Hero)
		} else if len(s.carried[in.Hero]) < 4 {
			s.carried[in.Hero] = append(s.carried[in.Hero], in.Item)
		}
		s.publish("status", s.status())
	})
	mux.HandleFunc("/events", func(w http.ResponseWriter, r *http.Request) {
		fl, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "no streaming", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		ch := make(chan []byte, 32)
		s.mu.Lock()
		s.subs[ch] = true
		s.mu.Unlock()
		defer func() { s.mu.Lock(); delete(s.subs, ch); s.mu.Unlock() }()
		ping := time.NewTicker(15 * time.Second)
		defer ping.Stop()
		for {
			select {
			case b := <-ch:
				fmt.Fprintf(w, "data: %s\n\n", b)
			case <-ping.C:
				fmt.Fprint(w, ": ping\n\n")
			case <-r.Context().Done():
				return
			}
			fl.Flush()
		}
	})
}

// simulate plays a fake match so the widget can be tried without Dota.
func (s *server) simulate() {
	alive, dead := true, false
	// a short draft first: hero selection with nothing picked yet (click heroes in the draft panel to try it)
	for i := 0; i < 240; i++ {
		time.Sleep(50 * time.Millisecond)
		snap := &Snapshot{}
		_ = json.Unmarshal([]byte(`{"map":{"matchid":"sim","clock_time":-90,"game_state":"DOTA_GAMERULES_STATE_HERO_SELECTION"}}`), snap)
		s.handle(snap)
	}
	s.mu.Lock()
	if len(s.enemies) == 0 {
		s.enemies = []string{"enigma", "tidehunter", "faceless_void", "lion", "sniper"}
		s.carried = map[string][]string{"enigma": {"black_king_bar", "refresher"}, "faceless_void": {"black_king_bar"}, "sniper": {"aeon_disk"}}
	}
	s.guessRoles()
	s.mu.Unlock()
	for clock := -60; clock <= 1700; clock++ {
		time.Sleep(50 * time.Millisecond)
		snap := &Snapshot{}
		_ = json.Unmarshal([]byte(fmt.Sprintf(`{"map":{"matchid":"sim","clock_time":%d,"game_state":"DOTA_GAMERULES_STATE_GAME_IN_PROGRESS","ward_purchase_cooldown":%d,"daytime":%t},
			"player":{"gold":%d,"team_name":"radiant","last_hits":%d},"hero":{"name":"npc_dota_hero_crystal_maiden","buyback_cost":1400,"respawn_seconds":%d},
			"abilities":{"ability3":{"name":"crystal_maiden_freezing_field","level":%d,"cooldown":%d,"ultimate":true}},
			"items":{"teleport0":{"name":"%s","cooldown":%d},"slot0":{"name":"item_glimmer_cape","cooldown":%d},"slot1":{"name":"%s"},"slot2":{"name":"item_smoke_of_deceit"}},
			"buildings":{"radiant":{"dota_goodguys_tower1_mid":{"health":%d},"dota_goodguys_tower1_top":{"health":1800}}}}`,
			clock, max(0, 500-clock)%130, clock < 0 || (clock/300)%2 == 0, 600+clock/2, max(0, clock)/11, map[bool]int{true: 32, false: 0}[clock >= 700 && clock < 732],
			min(1, max(0, clock-300)), max(0, 90-(clock+200)%150),
			map[bool]string{true: "empty", false: "item_tpscroll"}[clock > 400 && clock < 560], max(0, 80-(clock+900)%300), max(0, 14-(clock+500)%60),
			map[bool]string{true: "item_tranquil_boots", false: "item_boots"}[clock > 500], map[bool]int{true: 1800, false: 0}[clock < 640])), snap)
		snap.Hero.Alive = &alive
		if clock >= 700 && clock < 732 {
			snap.Hero.Alive = &dead
		}
		s.handle(snap)
	}
}

func openBrowser(url string) {
	cmd := map[string][]string{"windows": {"rundll32", "url.dll,FileProtocolHandler", url}, "darwin": {"open", url}}[runtime.GOOS]
	if cmd == nil {
		cmd = []string{"xdg-open", url}
	}
	_ = exec.Command(cmd[0], cmd[1:]...).Start()
}

func main() {
	port := flag.Int("port", 4700, "local port the game sends data to")
	doInstall := flag.Bool("install", false, "write the Game State Integration config into the Dota 2 folder and exit")
	dota := flag.String("dota", "", "path to the Dota 2 folder (\"dota 2 beta\") if it is not found automatically")
	sim := flag.Bool("simulate", false, "play a fake match at 20x speed (no Dota needed)")
	lan := flag.Bool("lan", false, "also accept connections from your home network, to open the widget on a phone")
	dumpPath := flag.String("dump", "", "append every raw game payload to this file (for troubleshooting)")
	noOpen := flag.Bool("no-open", false, "do not open the browser")
	flag.Parse()
	log.SetFlags(log.Ltime)

	cfg, cfgPath := loadConfig()
	s := &server{cfg: cfg, cfgPath: cfgPath, engine: &Engine{Rules: loadRules(), Role: cfg.Role}, subs: map[chan []byte]bool{}, state: "waiting", carried: map[string][]string{}, roles: map[string]int{}, announced: map[string]bool{}}
	s.heroes, s.items = loadHeroes()
	var general map[string]int
	s.engine.Profiles, s.dataMatches, general = loadProfiles()
	s.engine.FirstSmoke = general["general:first_smoke"]
	s.engine.Tips, s.engine.Bench, s.engine.EnemyNames = loadTips(general), loadBench(), map[string]string{}
	for k, h := range s.heroes {
		s.engine.EnemyNames[k] = h.Name
	}
	_ = json.Unmarshal(override("builds.json", buildsJSON), &s.builds)
	s.engine.OwnSkip = s.ownNoteDone
	_ = json.Unmarshal(draftJSON, &s.draft)
	var gf struct {
		Heroes map[string]Guide `json:"heroes"`
	}
	_ = json.Unmarshal(guidesJSON, &gf)
	s.guides = gf.Heroes
	s.draft.idx = map[string]int{}
	for i, k := range s.draft.Order {
		s.draft.idx[k] = i
	}
	s.engine.Counters = map[string][]Note{}
	for hero, list := range s.builds.Counters {
		for i, c := range list {
			// spoken a few minutes before opponents usually have the item, so there is time to save for it
			s.engine.Counters[hero] = append(s.engine.Counters[hero], Note{At: max(300, c.T-300) + 20*i, Text: fmt.Sprintf(
				"Against %s, high-level players buy %s %.1f times as often as usual, typically by %s (%d games)",
				s.heroes[hero].Name, s.builds.Items[c.Item].Name, c.Lift, clockStr(c.T), c.Games)})
		}
	}
	log.Printf("learned notes for %d heroes from %d analysed replays", len(s.engine.Profiles), s.dataMatches)
	s.saveConfig()

	if path, err := install(*dota, *port, cfg.Token); err != nil {
		log.Printf("Dota config not installed: %v", err)
		if *doInstall {
			os.Exit(1)
		}
	} else {
		log.Printf("Dota config written to %s", path)
		log.Printf("Also add  -gamestateintegration  to Dota 2's launch options in Steam, then restart Dota.")
	}
	if *doInstall {
		return
	}
	if *dumpPath != "" {
		f, err := os.OpenFile(*dumpPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
		if err != nil {
			log.Fatal(err)
		}
		s.dump = f
	}
	mux := http.NewServeMux()
	s.routes(mux)
	host := "127.0.0.1"
	if *lan {
		host = "0.0.0.0"
	}
	url := fmt.Sprintf("http://127.0.0.1:%d/", *port)
	log.Printf("Widget: %s   (keep this window open while you play)", url)
	if *sim {
		go s.simulate()
	}
	if !*noOpen {
		go func() { time.Sleep(400 * time.Millisecond); openBrowser(url) }()
	}
	log.Fatal(http.ListenAndServe(fmt.Sprintf("%s:%d", host, *port), mux))
}
