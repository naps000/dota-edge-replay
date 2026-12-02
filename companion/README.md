# DOTA EDGE Companion

A small program you run next to Dota 2. It shows and speaks short reminders that fit your role:
runes, lotus pools, Tormentor, a lost tower, a missing TP scroll, buyback gold.

It uses Dota's own **Game State Integration**: the game sends its clock and your own hero's state to this program
on your PC. The companion never reads or changes the game, and only receives what you can already see on screen.

## Use it
1. Run `companion` (on Windows: `companion.exe`). It writes one config file into your Dota 2 folder and opens the widget in your browser.
   If it cannot find Dota, run it once as `companion -dota "D:\SteamLibrary\steamapps\common\dota 2 beta"`.
2. In Steam: right-click Dota 2 → Properties → Launch Options → add `-gamestateintegration`. Restart Dota.
3. Pick your role in the widget, turn **Voice** on, and play. Keep the companion window open.

Put the widget on a second monitor, or run `companion -lan` and open `http://<your PC's address>:4700` on your phone.
To try it without Dota: `companion -simulate` plays a fake match at 20× speed.

To remove it, delete `game/dota/cfg/gamestate_integration/gamestate_integration_dotaedge.cfg` from the Dota 2 folder.

## In-game overlay (Windows)
`overlay/` wraps the companion in a transparent, click-through window that sits on top of the game:
reminders appear as one small line of text in the lower right that fades after six seconds, and a small strip on the right shows your ultimate and big-item
cooldowns and the next timers. It appears when a match starts and is invisible in the menus.

**No hotkeys needed for a normal game.** During hero selection the draft panel is open and clickable by itself and
walks through ranked All Pick in three steps: bans, enemy picks, then a last check in strategy time. When the game
starts the overlay locks, so clicks go to Dota. If fewer than five enemy heroes were entered, a hero picker opens
once; it closes and locks by itself after the fifth hero, or on Skip. The hero you lock in is read from the game.

**The lineups are read from the screen.** In strategy time and at the start of the game the overlay takes a picture
of the screen, finds the ten hero portraits in the top bar and fills in the enemies and allies by itself
(`overlay/scan.js`). It looks only at the picture, as a recording tool would, and never at the game; the size of the
portraits is worked out from your own hero, which the game reports. Heroes it is not sure about are left out and the
picker asks for them. It can be switched off in the settings ("Detect the heroes from the screen"). The last top-bar
picture and result are saved as `last-scan.png` and `last-scan.json` in the app's data folder
(`%APPDATA%\DOTA EDGE Overlay`), to send along when a hero is detected wrongly. This part has been tested on
generated pictures only, not yet on a real game.

1. Unzip the overlay and run `DOTA EDGE Overlay.exe`. It starts the companion for you and lives in the system tray.
2. Add `-gamestateintegration` to Dota 2's launch options (see above) and set Dota's display mode to **Borderless Window**
   (exclusive fullscreen hides every other window).
3. `Ctrl+Shift+O` hides or shows the overlay. Right-click the tray icon for the role setting and Quit.

### Enemy big skills
The game feed does not tell a player who the enemies are or what they cast, so this part is a stopwatch you drive:

1. Press `Ctrl+Alt+E` (or click "Set enemy heroes" on the overlay) and click the five enemy heroes.
2. Each enemy gets a row of buttons. Click one when you see it used; click a running timer to cancel it.
   - **Big skills**, with the real skill icon.
   - **Items** you add with the `+` button once you see the enemy carries them: BKB, Aeon Disk, Linken's, Refresher,
     Lotus Orb, Satanic, Hex and others (24 in total, up to 4 per enemy). Clicking an enemy's **Refresher** also
     clears that enemy's running skill and item timers.
   - **BB** for buyback (8:00 cooldown).
3. **Roshan died** starts three timers: Aegis expiry (5:00), earliest respawn (8:00) and latest respawn (11:00).
   Since 7.42 each Roshan kill shortens the respawn by a minute (down to 5:00-8:00); the overlay counts your clicks.
   **Tormentor died** starts its 10:00 respawn timer (the first Tormentor spawns at 15:00 and is announced automatically).
4. The buttons count down, and the overlay says things like "Black Hole could be back in 15 seconds",
   "Enigma has buyback again" or "Aegis expires in 30 seconds".

| Hotkey | Action |
|---|---|
| `Ctrl+Alt+1` … `5` | Enemy 1–5 used their ultimate |
| `Ctrl+Alt+Shift+1` … `5` | Enemy 1–5 bought back |
| `Ctrl+Alt+R` | Roshan died |
| `Ctrl+Alt+T` | Tormentor died |
| `Ctrl+Alt+E` | Pick the enemy heroes |
| `Ctrl+Shift+M` | Mute or unmute the voice |
| `Ctrl+Shift+O` | Hide or show the overlay |

Cooldowns come from `abilities.json`: every hero's active abilities and cooldown per level (127 heroes, 525 abilities)
plus the 24 trackable items,
generated from OpenDota's export of the game's data files by `tools/gen_abilities.py`. Re-run it after a balance patch.
The enemy's skill level and cooldown-reducing items are not visible, so the timer assumes the level typical for the
game time (ultimate level 2 from 12:00, level 3 from 24:00) and ignores items: treat it as an estimate.
Your **own** cooldowns are exact, because the game reports them live.

Skill, item and hero icons are loaded from Valve's CDN (not redistributed), so the overlay needs internet for the art.

### Draft mode (ranked All Pick)
During hero selection the overlay shows a draft panel instead of the in-game display, and switches back by itself
when the match starts. If the game does not report the draft phase, `Ctrl+Alt+D` opens and closes it by hand.

The game does not send the draft to a player, so you feed it: choose **Enemy pick**, **Ally pick**, **Banned** or
**My hero**, then click heroes in the grid (click again to remove). The panel is always clickable. It then suggests:

- **Bans**: before anything is picked, the heroes that are strongest and most picked this patch. Once you mark
  **My hero** (the hero you intend to play) or allies have picked, heroes that counter those rise to the top
  ("counters Medusa by 8.1 points").
- **Picks for your position**: heroes commonly played in your role, ranked by overall win rate, advantage against the
  enemy picks so far and synergy with your allies ("+8.1 vs Broodmother"). Clicking a suggestion marks it.

Enemy picks you enter carry straight into the in-game enemy panel (skills, items, buyback, role badges).

The numbers come from `draft.json`: about 380,000 Divine-and-above ranked All Pick matches since 7.42a, aggregated
through OpenDota's explorer by `python3 pipeline/draft.py`. A matchup score is how much better a hero does against
(or with) another than the two heroes' overall win rates predict, in percentage points; pairs with fewer than 150
games count as zero. They are averages over all skill-appropriate games, not a guarantee for one draft.

### Settings, click lock and reliability
- **`Ctrl+Alt+Space` opens the overlay's settings panel** and makes the overlay clickable; press it again (or "Done") to lock it.
  The panel has **Size** (60-180%) and **Opacity** (25-100%) sliders, the voice switch and the hotkey list. Settings are saved.
- **Guidance level**, at the top of the settings panel, sets how much the overlay says:
  - **Fully guided**: every reminder, tip and note (the default).
  - **Some guidance**: rune and objective timers, your status (TP, buyback, detection), enemy threats (level and item
    spikes, ganks, ultimates, kill windows), timers you started and counter items. No general tips, plain item timings,
    farm/fight phases or pace checks.
  - **I choose what I want**: twelve checkboxes, one per category.
  - **Just the notes**: silent. Nothing pops up or is spoken; the coming-up list still shows every note.

  The level filters both the pop-ups with their voice and the coming-up list. Timers, cooldowns and the build panel on
  the right are displays and stay visible at every level.
- **Hotkeys can be changed.** "Change hotkeys…" in the panel opens the settings page in your browser (the overlay itself
  never takes the keyboard). Click Change next to an action and press the new combination; it must include Ctrl or Alt,
  so a bare key can never be taken away from Dota. The overlay picks the change up immediately; Default restores one.
- **Locked by default**: outside that mode the overlay takes no clicks at all, so a stray click always reaches the game.
  Use the hotkeys for enemy ultimates, buybacks, Roshan and Tormentor, or tick "Buttons always clickable" in the panel.
- The window can never take keyboard focus, cannot be closed except through Quit in the tray menu, and puts itself
  back on top every few seconds. If the companion process or the page stops, it is restarted automatically.
  A hotkey that another program already uses simply does not register.

To see it without Dota, start it as `"DOTA EDGE Overlay.exe" --simulate`.
The overlay is an ordinary desktop window above the game; nothing is injected into Dota.
It has been checked headlessly on Linux, not yet on Windows over a live game.

Build: `cd overlay && npm ci && npm run package:win` (output in `overlay/dist`).

## Reminders
Timed reminders live in [`rules.json`](rules.json) (patch 7.42a timings). Copy that file next to the program and edit it to
change wording, timing or roles, or to switch one on or off (`"off": true`).

| Reminder | Who | When |
|---|---|---|
| Bounty runes | everyone at 0:00, then offlane and supports | every 4 min |
| Water runes | mid | 2:00 and 4:00 |
| Power rune | mid; side lanes get a "mid may rotate" warning at 6:00 | every 2 min from 6:00 |
| Lotus pool | offlane, supports | every 3 min until 21:00 |
| Wisdom rune | offlane, supports | every 7 min |
| Tormentor | everyone | 15:00 |
| Nightfall | supports | 5:00, 15:00, 25:00 ... |
| Stack a camp (off by default) | supports | every minute until 15:00 |
| Lost one of your towers | everyone, with warding advice for supports | when it happens |
| No TP scroll | everyone | after 3:00, repeats every 2.5 min |
| Observer ward back in stock | supports | when it happens |
| No buyback gold | everyone | after 25:00 |
| Ultimate ready | everyone | when your ultimate comes off cooldown |
| Midas ready | everyone | when Hand of Midas sits unused for 20 s |
| Died | everyone | when it happens |

## Tips
Besides fixed reminders, the companion gives short situational tips (blue "Tip" pop-ups, one at a time):

- **Night and day** from the game's own day/night flag: at nightfall it suggests smoking as a team (after 8:00) and tells
  cores to farm inside vision.
- **Enemy lineup**: once you pick the enemy heroes, tips follow from who they are. Invisible heroes → carry detection;
  big teamfight ultimates → spread out; hooks → stand behind creeps; Night Stalker → careful at 5:00; global ultimates;
  illusion heroes; healing-reliant heroes; passives that Break disables; fast pushers; silences.
- **Losing the lane**: if at 5:00 your last hits are under 65% of the usual figure for your role, or you have died twice,
  cores are told to let the wave come to the tower and farm there or ask for pulls and stacks; supports are told to pull
  and stack. Uses your own last hits and deaths from the game feed.
- **Last-hit check** for cores at 5, 10, 15 and 20 minutes against the median of pro and top-bracket players in the same
  position, from this repository's stats dataset (`benchmarks.json`, rebuilt with `python3 pipeline/stats.py --benchmarks`).

- **Learned from high-level games** (`profiles.json`): for every hero with enough pro / top-bracket games in the stats
  dataset, the pipeline measures where the hero spends each phase of the game, how often it joins kills and how fast it
  farms, compared with other heroes in the same position, and when key items and level 6 usually arrive. The overlay
  turns that into notes about the enemies you picked and about your own hero, for example:
  - "Batrider mostly farms between 15 and 20 minutes and rarely fights, spending 53% of that time in their own jungle"
  - "Grimstroke is very active between 5 and 10 minutes, joining a kill about every 2 minutes"
  - "Earthshaker usually has Blink Dagger around 10:42" and "… reaches level 6 around 5:56. Echo Slam will be available"
  - "High-level teams use their first smoke around 12:20"
  - **Early power spikes**: "Batrider as offlane is dangerous early: at level 3, around 2:38, they join kills 2.2 times as
    often as other offlane heroes at that level". The level (2-5) where the hero's kill involvement is at least 1.6 times
    its position's norm, from matches with a full timeline.
  - **Item power spikes**: an item-timing note adds "It is a power spike: they join 2.4 kills in the four minutes after it,
    against 0.9 before" when the jump is at least 1.5 times what the position normally shows over the same minutes
    (everyone fights more as the game goes on, so only the extra counts).
  - **Ganks**: "Death Prophet as mid leaves lane to gank: in 36% of 25 high-level games they join a kill in another lane
    before 10:00, first around 7:29, most often their safe lane, which is your off lane". Measured as kill involvement in
    a lane other than the one the hero spent minutes 1-4 in; shown for heroes that do it clearly more than others in that position.
  - **How the ultimate is used**: "Doom usually reaches level 6 around 7:57 and first uses Doom about 1 minute later. 78% of
    their Doom casts come in a fight with a kill, so expect it the moment a fight starts". From ultimate casts in matches
    with a full timeline (the 394 published replays; matches ingested as stats only do not carry casts).

  Every note states how many games it comes from. All 127 heroes have notes: item timings and lane results come from
  the wide OpenDota-parsed sample (`web/public/data/benchmarks/hero_role_benchmarks.json`), and the farm/fight/level-6
  notes from the replay-derived stats lines, for heroes with at least 8 such games. Rebuild with
  `python3 pipeline/profiles.py` after an ingest.
  Camp stacking is not measured in the replays. Stacking tips are instead assumed from the hero: a hand-kept list of
  heroes that usually farm stacks (Sven, Luna, Medusa, Templar Assassin, Alchemist and others) in `tips.json`.

### Items
- **Build panel** (right side, under your cooldowns): the usual build for your hero in your role, from the hero-role
  benchmark sample (items bought in at least 35% of games, in buying order, with the usual minute). Items you own, or
  have built past, are ticked. The next one is outlined and shows the gold you still need, counting components you
  already hold; when you can pay for it the overlay says "You can afford Blink Dagger".
- **Counter items** learned from the dataset: for each enemy hero, the situational items their opponents buy at least
  1.8 times as often as those same heroes normally do, for example Monkey King Bar against Phantom Assassin,
  Force Staff against Riki, Linken's Sphere against Beastmaster or Batrider, Spirit Vessel against Morphling.
  Spoken from 9:00 with the multiplier and the number of games. Only clear cases qualify (25 enemy heroes so far).
- **Utilities**: a TP Scroll cooldown in the strip, a buyback chip from 20:00 ("ready" or the gold you are short),
  "No detection in your inventory" for supports when the enemy has an invisibility hero, and a nudge at nightfall when
  you are holding a Smoke of Deceit.

Rebuild the item data with `python3 pipeline/builds.py` (writes `builds.json`).

### Hero guides (all 127 heroes)
In a match the guide is delivered **one line at a time, when it matters**. A small "coming up" list at the lower right, just above the tip line, shows
the next five notes for this match, soonest first, each with the usual time of its event: red for an enemy, green for an
ally, gold for your own hero ("7:23  Batrider: level 6 ~5:48, first Flaming Lasso ~7:23"). When a note's moment comes
it pops up as that same single line and the full sentence is spoken. `Ctrl+Alt+G` hides or shows the list.

The complete guide (**playing** your hero, **against** each enemy in its badge position, **with** each ally) is still
available as a panel from **Full guides** when the overlay is unlocked, and on the site under Heroes.

`python3 pipeline/guides.py` writes them (`guides.json`): for every hero and position with data, lines on strength this
patch, lane results, last-hit medians, early level spike, ganks, level 6 and how the ultimate is used, item timings and
the item that changes how the hero plays, when it fights, farms and dies most, win rate by game length, stacking,
learned counter items, counter picks, good matchups and best partners. About 5,000 lines over 293 hero-and-position
combinations. Nothing is written by hand per hero; each line carries its numbers, and a line only appears when the
data clears its threshold, so better-sampled heroes have longer guides (Treant Protector currently has the shortest).

Allies you enter also get timed notes during the match ("Your Earthshaker usually has Blink Dagger around 12:05.
They fight much more once they have it: group up with them then").

### Roles
Notes depend on position, because the same hero plays differently as a core or a support (in the data, Earthshaker has
Blink around 12:05 as mid but 17:22 as soft support).

- **Your role**: the row of `1`-`5` buttons under the enemy panel. At the start of a match it is set to the position
  your hero is usually played in; click another number if that is wrong.
- **Enemy roles**: each enemy icon carries a small position badge. The overlay assigns the five enemies the most likely
  distinct positions from high-level games; click an icon to step it through 1-5.
- Notes then use the hero-in-that-position profile when there are enough games ("Earthshaker as mid mostly farms…"),
  and fall back to the hero's overall profile otherwise. Tips can also be limited to enemy positions (`enemy_roles`):
  the stacking tips only apply to enemy cores.

- **Notes anticipate.** Every learned hero note is spoken before the thing it describes, by a fixed lead: 2 minutes before
  an item usually lands, 75 seconds before a fighting or farming phase and before level 6, 100 seconds before the usual
  first gank, 60 seconds before an early level spike or a kill window. The ultimate note names when the first cast
  usually comes and how many casts to expect by the next round number ("casts the first Flaming Lasso around 7:23. By
  10:00 they have typically used it 1 time"). Each note stores the event time (`t`) next to when it is spoken (`at`), and
  `pipeline/check_data.py` fails if any note is not at least 30 seconds ahead (3,935 notes checked).
- **Timing follows the data.** Tips that are about a stage of the game take their time from the parsed matches, not from a
  fixed clock: `at_from` in `tips.json` points at the usual time of an event (`general:first_tower`, `first_roshan`,
  `first_tormentor`, `first_smoke`, `carry_jungle_start`) or of an item purchase (`item:manta`), and `{t}` in the text
  quotes it ("High-level teams usually take the first Roshan around 28:15"). Counter-item notes are spoken five minutes
  before opponents usually have that item. Rule-based timers (runes, lotus, the 15:00 Tormentor spawn) stay on the game clock.

Tips live in [`tips.json`](tips.json); copy it next to the program to edit, add or remove them. Each tip can be limited
by role, by your own hero, by enemy heroes, and by time or nightfall. The hero advice is deliberately general and
hand-written, so adjust it to the current patch as you see fit.

## Limits
- The game feed for a player only covers the clock, your own hero, gold, items and your team's buildings.
  **Enemy positions, enemy towers and Roshan are not in it**, so there are no reminders for those.
- The state-based reminders (towers, TP, wards, buyback, cooldowns) were tested against simulated data, not yet against a live game.
  If one misbehaves, run `companion -dump gsi.log` for a match and share the file.

## Build
```bash
cd companion && go test ./... && go build -o companion .
GOOS=windows GOARCH=amd64 go build -o companion.exe .
```
No dependencies beyond the Go standard library.
