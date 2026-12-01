// inspect: list entity classes / combat-log types and dump selected classes (dev tool).
package main

import (
	"fmt"
	"os"
	"sort"
	"strings"

	"github.com/dotabuff/manta"
	"github.com/dotabuff/manta/dota"
)

func main() {
	f, _ := os.Open(os.Args[1])
	p, _ := manta.NewStreamParser(f)
	counts := map[string]int{}
	names := map[string]map[string]int{}
	dumped := map[string]bool{}
	want := strings.Split(os.Args[2], ",")
	clt := map[string]int{}
	p.Callbacks.OnCMsgDOTACombatLogEntry(func(m *dota.CMsgDOTACombatLogEntry) error {
		clt[m.GetType().String()]++
		return nil
	})
	p.OnEntity(func(e *manta.Entity, op manta.EntityOp) error {
		cn := e.GetClassName()
		if op.Flag(manta.EntityOpCreated) {
			counts[cn]++
			if v := e.Get("m_pEntity.m_nameStringTableIndex"); v != nil {
				var idx int32
				fmt.Sscan(fmt.Sprint(v), &idx)
				n, _ := p.LookupStringByIndex("EntityNames", idx)
				if names[cn] == nil {
					names[cn] = map[string]int{}
				}
				names[cn][n]++
			}
		}
		for _, w := range want {
			if w != "" && strings.Contains(cn, w) && !dumped[cn] && p.Tick > 30000 {
				dumped[cn] = true
				m := e.Map()
				ks := []string{}
				for k := range m {
					if strings.Contains(k, "m_hItems.") || strings.Contains(k, "m_vecAbilities") || strings.Contains(k, "m_hAbilities") {
						continue
					}
					ks = append(ks, k)
				}
				sort.Strings(ks)
				fmt.Printf("=== DUMP %s\n", cn)
				for _, k := range ks {
					fmt.Printf("  %s = %v\n", k, m[k])
				}
			}
		}
		return nil
	})
	p.Start()
	ks := []string{}
	for k := range counts {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	for _, k := range ks {
		ns := []string{}
		for n, c := range names[k] {
			ns = append(ns, fmt.Sprintf("%s:%d", n, c))
		}
		sort.Strings(ns)
		if len(ns) > 25 {
			ns = append(ns[:25], "...")
		}
		fmt.Printf("CLASS %s %d %v\n", k, counts[k], ns)
	}
	fmt.Println("COMBATLOG", clt)
}
