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
	_ "embed"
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
	"sync"
	"time"
)

//go:embed web/index.html
var indexHTML []byte

//go:embed web/overlay.html
var overlayHTML []byte

//go:embed abilities.json
var abilitiesJSON []byte

//go:embed rules.json
var defaultRules []byte

type config struct {
	Token string `json:"token"`
	Role  int    `json:"role"`
}

type server struct {
	mu       sync.Mutex
	cfg      config
	cfgPath  string
	engine   *Engine
	clock    int
	state    string
	hero     string
	lastSeen time.Time
	cds      []Cooldown
	heroes   map[string]HeroSkills // abilities.json
	enemies  []string              // hero keys the player picked for this match
	match    string
	subs     map[chan []byte]bool
	dump     io.Writer
}

// HeroSkills is one hero's entry in abilities.json.
type HeroSkills struct {
	Name   string  `json:"name"`
	Skills []Skill `json:"skills"`
}

func loadHeroes() map[string]HeroSkills {
	var f struct {
		Heroes map[string]HeroSkills `json:"heroes"`
	}
	if err := json.Unmarshal(abilitiesJSON, &f); err != nil {
		log.Fatalf("abilities.json: %v", err)
	}
	return f.Heroes
}

// enemyView is what the widgets draw: each picked enemy with its big skills and any running countdown.
func (s *server) enemyView() []map[string]any {
	timers := s.engine.EnemyTimers()
	out := []map[string]any{}
	for _, key := range s.enemies {
		skills := []map[string]any{}
		for _, k := range s.heroes[key].Skills {
			if !k.Big {
				continue
			}
			m := map[string]any{"id": k.ID, "name": k.Name, "ult": k.Ult, "cd": k.AssumedCooldown(s.clock)}
			if t, ok := timers[k.ID]; ok {
				m["left"], m["total"] = t[0], t[1]
			}
			skills = append(skills, m)
		}
		out = append(out, map[string]any{"hero": key, "name": s.heroes[key].Name, "skills": skills})
	}
	return out
}

// findSkill looks an ability up among the picked enemies only.
func (s *server) findSkill(id string) (Skill, bool) {
	for _, key := range s.enemies {
		for _, k := range s.heroes[key].Skills {
			if k.ID == id {
				return k, true
			}
		}
	}
	return Skill{}, false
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
	return c, path
}

func (s *server) saveConfig() {
	_ = os.MkdirAll(filepath.Dir(s.cfgPath), 0o755)
	b, _ := json.MarshalIndent(s.cfg, "", " ")
	_ = os.WriteFile(s.cfgPath, b, 0o600)
}

func loadRules() []Rule {
	raw := defaultRules
	exe, _ := os.Executable()
	for _, p := range []string{"rules.json", filepath.Join(filepath.Dir(exe), "rules.json")} {
		if b, err := os.ReadFile(p); err == nil {
			log.Printf("using reminders from %s", p)
			raw = b
			break
		}
	}
	var f struct {
		Rules []Rule `json:"rules"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		log.Fatalf("rules.json: %v", err)
	}
	return f.Rules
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
		"clock": s.clock, "state": s.state, "hero": s.hero, "role": s.cfg.Role, "cooldowns": s.cds, "enemies": s.enemyView(),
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
			s.enemies = nil
		}
		s.match = snap.Map.MatchID
	}
	s.clock, s.state = snap.Map.Clock, snap.Map.GameState
	if snap.Hero != nil {
		s.hero = snap.Hero.Name
	}
	s.cds = Cooldowns(snap)
	s.engine.Role = s.cfg.Role
	for _, a := range s.engine.Update(snap) {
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
		s.cfg.Role = in.Role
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
		s.publish("status", s.status())
	})
	// {"id": "enigma_black_hole"} starts that countdown (again = cancel); {"slot": 2} is the second enemy's ultimate.
	mux.HandleFunc("/api/cast", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			ID   string `json:"id"`
			Slot int    `json:"slot"`
		}
		if !jsonPost(w, r, &in) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if in.ID == "" && in.Slot >= 1 && in.Slot <= len(s.enemies) {
			for _, k := range s.heroes[s.enemies[in.Slot-1]].Skills {
				if k.Big && (k.Ult || in.ID == "") {
					in.ID = k.ID
				}
			}
		}
		k, ok := s.findSkill(in.ID)
		if !ok {
			http.Error(w, "not one of the picked enemies' abilities", http.StatusNotFound)
			return
		}
		if _, running := s.engine.EnemyTimers()[k.ID]; running && in.Slot == 0 {
			s.engine.Cancel(k.ID)
		} else {
			s.engine.Cast(k)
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
	s.mu.Lock()
	s.enemies = []string{"enigma", "tidehunter", "faceless_void", "lion", "sniper"}
	s.mu.Unlock()
	for clock := -60; clock <= 1700; clock++ {
		time.Sleep(50 * time.Millisecond)
		snap := &Snapshot{}
		_ = json.Unmarshal([]byte(fmt.Sprintf(`{"map":{"matchid":"sim","clock_time":%d,"game_state":"DOTA_GAMERULES_STATE_GAME_IN_PROGRESS","ward_purchase_cooldown":%d},
			"player":{"gold":%d,"team_name":"radiant"},"hero":{"name":"npc_dota_hero_crystal_maiden","buyback_cost":1400,"respawn_seconds":%d},
			"abilities":{"ability3":{"name":"crystal_maiden_freezing_field","level":%d,"cooldown":%d,"ultimate":true}},
			"items":{"teleport0":{"name":"%s"},"slot0":{"name":"item_glimmer_cape","cooldown":%d}},
			"buildings":{"radiant":{"dota_goodguys_tower1_mid":{"health":%d},"dota_goodguys_tower1_top":{"health":1800}}}}`,
			clock, max(0, 500-clock)%130, 600+clock/2, map[bool]int{true: 32, false: 0}[clock >= 700 && clock < 732],
			min(1, max(0, clock-300)), max(0, 90-(clock+200)%150),
			map[bool]string{true: "empty", false: "item_tpscroll"}[clock > 400 && clock < 560], max(0, 14-(clock+500)%60), map[bool]int{true: 1800, false: 0}[clock < 640])), snap)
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
	s := &server{cfg: cfg, cfgPath: cfgPath, engine: &Engine{Rules: loadRules(), Role: cfg.Role}, subs: map[chan []byte]bool{}, state: "waiting", heroes: loadHeroes()}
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
