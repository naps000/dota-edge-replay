package main

// Step 3 of the motion work: real positions and facing at a higher rate than the base timeline, kept small by
// dropping samples a straight line already explains (synchronised-distance Douglas-Peucker), quantising and
// delta-encoding; plus the exact tick a hero's neutral / enchantment slot changed. Everything here only runs
// with -motion.

import (
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

// sampling grid (parse ticks; the replay networks state every 2 ticks) and pruning tolerances
var (
	heroGrid  uint32  = 2 // every packet (15 Hz) before pruning: 10 Hz missed fast turns (yaw p99 18 deg)
	creepGrid uint32  = 6 // 5 Hz
	heroTol   float64 = 5 // units
	creepTol  float64 = 16
	yawTol    float64 = 4  // degrees, heroes
	cYawTol   float64 = 20 // degrees, the rest
	heroQ     float64 = 1  // position quantum, units
	creepQ    float64 = 8
	jumpDist  float64 = 400 // a move this long between two grid samples starts a new run (blink, teleport)
)

type sample struct {
	tick     uint32
	raw      float64
	x, y, yw float32
}

type mNeutral struct {
	tick     uint32
	raw      float64
	l        *life
	slot     int // 0 neutral, 1 enchantment
	old, new string
	oldTo    int // where the old item went: inventory slot 0..18, -1 not on this hero any more, -2 none
}

type mFound struct {
	tick                         uint32
	pid                          int32
	tier, enhLevel, trinketLevel int32
	itemID, enhID                int32
}

func (m *motion) registerNeutral() {
	m.p.Callbacks.OnCDOTAUserMsg_FoundNeutralItem(func(msg *dota.CDOTAUserMsg_FoundNeutralItem) error {
		m.found = append(m.found, &mFound{tick: m.p.Tick, pid: msg.GetPlayerId(), tier: int32(msg.GetItemTier()), enhLevel: int32(msg.GetEnhancementLevel()),
			trinketLevel: int32(msg.GetTrinketLevel()), itemID: int32(msg.GetItemAbilityId()), enhID: int32(msg.GetEnhancementAbilityId())})
		return nil
	})
}

var pathClasses = map[string]bool{"CDOTA_BaseNPC_Creep_Lane": true, "CDOTA_BaseNPC_Creep_Neutral": true, "CDOTA_BaseNPC_Creep_Siege": true,
	"CDOTA_Unit_Courier": true, "CDOTA_Unit_Roshan": true, "CDOTA_Unit_Miniboss": true}

// clock runs the grid sampler once per packet, on the first entity update of the next packet, so every update of
// the sampled packet has been applied.
func (m *motion) clock() {
	if m.p.Tick == m.lastTick {
		return
	}
	if m.lastTick != 0 {
		m.sampleGrid(m.lastTick, m.lastRaw)
	}
	m.lastTick, m.lastRaw = m.p.Tick, m.rawTime()
}

func (m *motion) sampleGrid(t uint32, raw float64) {
	doH, doC := t >= m.heroNext, t >= m.creepNxt
	if !doH && !doC {
		return
	}
	if doH {
		m.heroNext = t - t%heroGrid + heroGrid
	}
	if doC {
		m.creepNxt = t - t%creepGrid + creepGrid
	}
	keep := m.pl[:0]
	for _, l := range m.pl {
		if l.gone {
			continue
		}
		keep = append(keep, l)
		if (l.pk == 1 && !doH) || (l.pk == 2 && !doC) || l.pk <= 0 || !l.alive || (l.x == 0 && l.y == 0) {
			continue
		}
		if l.pk == 2 && l.died != 0 {
			continue
		}
		if n := len(l.samp); n > 0 && l.samp[n-1].raw == raw {
			continue // paused
		}
		l.samp = append(l.samp, sample{t, raw, float32(l.x), float32(l.y), float32(l.yaw)})
	}
	m.pl = keep
}

// onPathUnit decides whether a unit is sampled, records every networked change for the error check, and watches
// a hero's neutral (16) and enchantment (17) slots.
func (m *motion) onPathUnit(e *manta.Entity, l *life) {
	isHero := strings.HasPrefix(l.class, "CDOTA_Unit_Hero_")
	if l.pk == 0 {
		switch {
		case isHero && !l.illusion:
			l.pk = 1
		case pathClasses[l.class]:
			l.pk = 2
		default:
			l.pk = -1
		}
		if l.pk > 0 {
			m.pl = append(m.pl, l)
		}
	}
	if l.pk == 1 && l.illusion {
		l.pk = -1
	}
	if l.pk <= 0 {
		return
	}
	if (l.pk == 1 || l.idx%8 == 0) && l.alive && (l.x != 0 || l.y != 0) {
		if n := len(l.ref); n == 0 || l.ref[n-1].x != float32(l.x) || l.ref[n-1].y != float32(l.y) || l.ref[n-1].yw != float32(l.yaw) {
			l.ref = append(l.ref, sample{m.p.Tick, m.rawTime(), float32(l.x), float32(l.y), float32(l.yaw)})
		}
	}
	if l.pk != 1 {
		return
	}
	if pid := num(e, "m_iPlayerID"); !math.IsNaN(pid) {
		l.pid = int32(pid)
	}
	var cur [2]uint64
	for s := 0; s < 2; s++ {
		cur[s] = handleOf(e, "m_hItems.00"+[]string{"16", "17"}[s])
		if cur[s] != nullHandle && m.itemName[cur[s]] == "" {
			if ie := m.p.FindEntityByHandle(cur[s]); ie != nil {
				m.itemName[cur[s]] = m.ent(ie)
			}
		}
	}
	if !l.slotSeen {
		l.slotSeen = true
		l.slotH = [2]uint64{nullHandle, nullHandle}
	}
	for s := 0; s < 2; s++ {
		old := l.slotH[s]
		if cur[s] == old {
			continue
		}
		ev := &mNeutral{tick: m.p.Tick, raw: m.rawTime(), l: l, slot: s, old: m.itemName[old], new: m.itemName[cur[s]], oldTo: -2}
		if old != nullHandle {
			ev.oldTo = -1
			for i := 0; i < 19; i++ {
				if i != 16+s && handleOf(e, "m_hItems."+pad4(i)) == old {
					ev.oldTo = i
					break
				}
			}
		}
		m.neutral = append(m.neutral, ev)
		l.slotH[s] = cur[s]
	}
}

// setTune reads "heroGrid,creepGrid,heroTol,creepTol,yawTol,creepYawTol,creepQ" (development only)
func setTune(v string) {
	var f [7]float64
	if n, _ := fmt.Sscanf(v, "%g,%g,%g,%g,%g,%g,%g", &f[0], &f[1], &f[2], &f[3], &f[4], &f[5], &f[6]); n == 7 {
		heroGrid, creepGrid, heroTol, creepTol, yawTol, cYawTol, creepQ = uint32(f[0]), uint32(f[1]), f[2], f[3], f[4], f[5], f[6]
	}
}

func pad4(i int) string { return string([]byte{'0', '0', byte('0' + i/10), byte('0' + i%10)}) }

// posAt is the unit's sampled position nearest to parse tick t (within maxGap ticks); buildings use their spot.
func posAt(l *life, t uint32, maxGap uint32) (float64, float64, bool) {
	if l == nil {
		return 0, 0, false
	}
	if len(l.samp) == 0 {
		if l.pk <= 0 && (l.x != 0 || l.y != 0) {
			return l.x, l.y, true
		}
		return 0, 0, false
	}
	i := sort.Search(len(l.samp), func(i int) bool { return l.samp[i].tick >= t })
	best, bd := -1, uint32(math.MaxUint32)
	for _, j := range []int{i - 1, i} {
		if j >= 0 && j < len(l.samp) {
			if d := absDiff(l.samp[j].tick, t); d < bd {
				best, bd = j, d
			}
		}
	}
	if best < 0 || bd > maxGap {
		return 0, 0, false
	}
	return float64(l.samp[best].x), float64(l.samp[best].y), true
}

// dpKeep marks the samples a synchronised-distance Douglas-Peucker keeps: every dropped sample lies within tol of
// the straight line between the kept ones at the same instant. dist(i, a, b) is the error of sample i on a..b.
func dpKeep(n int, tol float64, dist func(i, a, b int) float64) []bool {
	keep := make([]bool, n)
	if n == 0 {
		return keep
	}
	keep[0], keep[n-1] = true, true
	type seg struct{ a, b int }
	st := []seg{{0, n - 1}}
	for len(st) > 0 {
		s := st[len(st)-1]
		st = st[:len(st)-1]
		worst, wi := -1.0, -1
		for i := s.a + 1; i < s.b; i++ {
			if d := dist(i, s.a, s.b); d > worst {
				worst, wi = d, i
			}
		}
		if wi >= 0 && worst > tol {
			keep[wi] = true
			st = append(st, seg{s.a, wi}, seg{wi, s.b})
		}
	}
	return keep
}

func angDiff(a, b float64) float64 {
	d := math.Mod(a-b, 360)
	if d > 180 {
		d -= 360
	} else if d < -180 {
		d += 360
	}
	return d
}

type pkey struct {
	tick uint32
	raw  float64
	x, y float64 // quantised world position
}
type ykey struct {
	tick uint32
	raw  float64
	yb   int32 // 0..255, 256 steps per turn
}

type pathRun struct {
	l    *life
	keys []pkey
	ykey []ykey
}

func lerpTick(t, t0, t1 uint32) float64 {
	if t1 == t0 {
		return 0
	}
	return float64(t-t0) / float64(t1-t0)
}

// buildPaths splits each sampled unit into runs (alive and no jump), prunes and quantises them, and measures how far
// the result is from every networked change (15 Hz) of the units that kept one.
func (m *motion) buildPaths() ([]*pathRun, map[string]float64) {
	var runs []*pathRun
	var errH, errC, yawH, yawC []float64
	st := map[string]float64{}
	for _, l := range m.lives {
		if l.pk <= 0 || len(l.samp) == 0 {
			continue
		}
		grid, tol, q := heroGrid, heroTol, heroQ
		if l.pk == 2 {
			grid, tol, q = creepGrid, creepTol, creepQ
		}
		var lruns []*pathRun
		start := 0
		for i := 1; i <= len(l.samp); i++ {
			cut := i == len(l.samp)
			if !cut {
				a, b := l.samp[i-1], l.samp[i]
				cut = b.tick-a.tick > 2*grid+4 || math.Hypot(float64(b.x-a.x), float64(b.y-a.y)) > jumpDist
			}
			if !cut {
				continue
			}
			s := l.samp[start:i]
			start = i
			r := &pathRun{l: l}
			n := len(s)
			st["samples"] += float64(n)
			if l.pk == 1 {
				st["samples_hero"] += float64(n)
			}
			kp := dpKeep(n, tol, func(i, a, b int) float64 {
				f := lerpTick(s[i].tick, s[a].tick, s[b].tick)
				x := float64(s[a].x) + f*float64(s[b].x-s[a].x)
				y := float64(s[a].y) + f*float64(s[b].y-s[a].y)
				return math.Hypot(x-float64(s[i].x), y-float64(s[i].y))
			})
			// facing: unwrap, then the same pruning in one dimension
			uw := make([]float64, n)
			for i := range s {
				if i == 0 {
					uw[i] = float64(s[i].yw)
				} else {
					uw[i] = uw[i-1] + angDiff(float64(s[i].yw), float64(s[i-1].yw))
				}
			}
			yt := yawTol
			if l.pk == 2 {
				yt = cYawTol
			}
			ky := dpKeep(n, yt, func(i, a, b int) float64 {
				f := lerpTick(s[i].tick, s[a].tick, s[b].tick)
				d := math.Abs(uw[a] + f*(uw[b]-uw[a]) - uw[i])
				if math.Abs(uw[b]-uw[a]) > 150 {
					// the reader turns the short way round: never leave a gap of half a turn or more between keys;
					// split at the worst point (the turn), not the first
					return 1e6 + d - math.Abs(float64(2*i-a-b))*1e-3
				}
				return d
			})
			for i := range s {
				if kp[i] {
					r.keys = append(r.keys, pkey{s[i].tick, s[i].raw, math.Round(float64(s[i].x)/q) * q, math.Round(float64(s[i].y)/q) * q})
				}
				if ky[i] {
					yb := int32(math.Round(float64(s[i].yw)/360*256)) & 255
					r.ykey = append(r.ykey, ykey{s[i].tick, s[i].raw, yb})
				}
			}
			st["keys"] += float64(len(r.keys))
			st["yaw_keys"] += float64(len(r.ykey))
			if l.pk == 1 {
				st["keys_hero"] += float64(len(r.keys))
				st["yaw_keys_hero"] += float64(len(r.ykey))
			}
			lruns = append(lruns, r)
			runs = append(runs, r)
		}
		// reconstruction error against every networked change inside a run
		ri := 0
		for _, p := range l.ref {
			for ri < len(lruns) && lruns[ri].keys[len(lruns[ri].keys)-1].tick < p.tick {
				ri++
			}
			if ri >= len(lruns) {
				break
			}
			r := lruns[ri]
			if p.tick < r.keys[0].tick {
				continue
			}
			k := sort.Search(len(r.keys), func(i int) bool { return r.keys[i].tick >= p.tick })
			var x, y float64
			if r.keys[k].tick == p.tick || k == 0 {
				x, y = r.keys[k].x, r.keys[k].y
			} else {
				a, b := r.keys[k-1], r.keys[k]
				f := lerpTick(p.tick, a.tick, b.tick)
				x, y = a.x+f*(b.x-a.x), a.y+f*(b.y-a.y)
			}
			e := math.Hypot(x-float64(p.x), y-float64(p.y))
			j := sort.Search(len(r.ykey), func(i int) bool { return r.ykey[i].tick >= p.tick })
			var yw float64
			if j >= len(r.ykey) {
				j = len(r.ykey) - 1
			}
			if r.ykey[j].tick == p.tick || j == 0 {
				yw = float64(r.ykey[j].yb) * 360 / 256
			} else {
				a, b := float64(r.ykey[j-1].yb)*360/256, float64(r.ykey[j].yb)*360/256
				f := lerpTick(p.tick, r.ykey[j-1].tick, r.ykey[j].tick)
				yw = a + f*angDiff(b, a)
			}
			ye := math.Abs(angDiff(yw, float64(p.yw)))
			if l.pk == 1 {
				errH, yawH = append(errH, e), append(yawH, ye)
			} else {
				errC, yawC = append(errC, e), append(yawC, ye)
			}
		}
	}
	pct := func(a []float64, name string) {
		if len(a) == 0 {
			return
		}
		sort.Float64s(a)
		st[name+"_n"] = float64(len(a))
		st[name+"_median"] = a[len(a)/2]
		st[name+"_p99"] = a[len(a)*99/100]
		st[name+"_max"] = a[len(a)-1]
		lim := 30.0
		if strings.Contains(name, "units") {
			lim = 50
		}
		big := len(a) - sort.SearchFloat64s(a, lim)
		st[name+"_over_"+fmt.Sprint(lim)] = float64(big)
	}
	pct(errH, "err_hero_units")
	pct(errC, "err_creep_units")
	pct(yawH, "err_hero_yaw_deg")
	pct(yawC, "err_creep_yaw_deg")
	st["runs"] = float64(len(runs))
	return runs, st
}
