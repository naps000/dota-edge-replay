import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "In-game overlay for Dota 2 (Windows, early version)", description: "A transparent Windows overlay for Dota 2 with rune and objective timers, your cooldowns, draft suggestions and notes on each enemy hero, built on the game's official Game State Integration." };

const REPO = "https://github.com/naps000/dota-edge-replay";

const HOTKEYS: [string, string][] = [
  ["Ctrl+Alt+Space", "Open or close the settings panel (this also makes the overlay clickable)"],
  ["Ctrl+Alt+1 … 5", "Enemy 1–5 used their ultimate"],
  ["Ctrl+Alt+Shift+1 … 5", "Enemy 1–5 bought back"],
  ["Ctrl+Alt+R / Ctrl+Alt+T", "Roshan died / Tormentor died"],
  ["Ctrl+Alt+E", "Pick the enemy heroes"],
  ["Ctrl+Alt+D", "Show or hide the draft panel"],
  ["Ctrl+Alt+G", "Show or hide the coming-up notes"],
  ["Ctrl+Shift+M", "Mute or unmute the voice"],
  ["Ctrl+Shift+O", "Hide or show the whole overlay"],
];

export default function Overlay() {
  return (
    <div className="prose guide">
      <p className="step">Separate add-on · not needed for the website</p>
      <h1>In-game overlay</h1>
      <p>A transparent overlay for Windows that sits on top of Dota 2 and tells you what is coming, a little before it happens:
        rune and objective timers, your cooldowns and next item, and notes about each enemy and ally learned from the matches on this site.</p>
      <p className="note"><b>Early version.</b> It passes its automated tests and a simulated match, but it has not yet been verified over a live
        Dota 2 game. Try it in a bot match first.</p>

      <img className="shot" src="/overlay/feed.webp" alt="The overlay during a match: enemy panel on the left; cooldowns, build and timers on the right, with the coming-up notes and the tip line below them" loading="lazy" />
      <p className="mut small">Preview from a simulated match. The dark background is only for the preview; over the game the overlay is transparent.</p>

      <h2>Get it</h2>
      <p><a className="btn" href={`${REPO}/releases/download/overlay-latest/DOTA-EDGE-Overlay-win64.zip`}>Download for Windows</a></p>
      <p className="mut small">A zip of about 100 MB, rebuilt from the latest code. No account needed. Windows 10 or 11, 64-bit.</p>
      <ul>
        <li>Or build it yourself: <code>cd companion/overlay &amp;&amp; npm ci &amp;&amp; npm run package:win</code> (Go and Node required).
          Source and full documentation: <a href={`${REPO}/tree/main/companion`}>companion/</a>.</li>
      </ul>

      <h2>Set up</h2>
      <ol>
        <li>Unzip and run <b>DOTA EDGE Overlay.exe</b>. Windows warns that it is unsigned. It writes one settings file into your Dota 2 folder
          and then lives in the system tray.</li>
        <li>In Steam: right-click Dota 2 → Properties → Launch Options → add <code>-gamestateintegration</code>. Restart Dota.</li>
        <li>In Dota&apos;s video settings choose <b>Borderless Window</b>. In exclusive fullscreen no other window can appear over the game.</li>
        <li>Play. No hotkeys are needed: the draft panel is open and clickable during hero selection, and the overlay locks by itself when the game starts so your clicks go to Dota.</li>
      </ol>
      <p>To see it without Dota, start it as <code>&quot;DOTA EDGE Overlay.exe&quot; --simulate</code>.</p>

      <h2>During the draft</h2>
      <img className="shot" src="/overlay/draft.webp" alt="The draft panel: hero grid with picks marked, suggested bans and suggested picks" loading="lazy" />
      <ul>
        <li>The game does not send the draft to a player, so you click it in. The panel follows ranked All Pick in three steps: bans, enemy picks, then a last check in strategy time. Your own hero is read from the game.</li>
        <li>The heroes are also read from the screen by themselves: in strategy time and at the start of the game the overlay looks at the ten portraits in the top bar and fills in both teams. It only looks at a picture of the screen, never at the game. This is new and has only been tested on generated pictures; it can be switched off in the settings.</li>
        <li>If the game starts and some enemies are still missing, a hero picker opens once. It closes and locks after the fifth hero, or when you press Skip.</li>
        <li><b>Ban suggestions</b>: the strongest heroes this patch, then heroes that counter the hero you mark as yours.</li>
        <li><b>Pick suggestions</b> for your position, from win rate, advantage against the enemy picks and synergy with allies.</li>
        <li>The enemies you enter carry into the match automatically.</li>
      </ul>

      <h2>During the match</h2>
      <ul>
        <li><b>Coming-up notes</b> (lower right): the next five things to expect, one line each, with the usual time: an enemy&apos;s level spike,
          first gank, level 6 and first ultimate, item timings and power spikes, when they fight, farm and die most. Each is also spoken,
          a minute or two before it usually happens. The full guides are under <Link href="/heroes/">Heroes</Link>.</li>
        <li><b>Enemy panel</b> (left): a button per big skill, item and buyback. Click or press the hotkey when you see it used and it counts down.
          The small number on each hero is its position; click to correct it.</li>
        <li><b>Your side</b> (right): your ultimate and item cooldowns, TP and buyback status, the usual build for your hero and role with the gold
          still needed for the next item, and rune, lotus, Roshan and Tormentor timers.</li>
        <li><b>Your role</b>: the 1–5 buttons. It is set from your hero at the start; change it if it is wrong.</li>
      </ul>

      <h2>Hotkeys</h2>
      <div className="scroll data">
        <table><tbody>{HOTKEYS.map(([k, d]) => <tr key={k}><td style={{ whiteSpace: "nowrap" }}><kbd>{k}</kbd></td><td>{d}</td></tr>)}</tbody></table>
      </div>
      <p>All of them can be changed: open the settings panel and choose &quot;Change hotkeys…&quot;. A hotkey must include Ctrl or Alt, so a bare
        key is never taken away from Dota.</p>

      <h2>Settings and safety</h2>
      <ul>
        <li><b>Guidance level</b>: Fully guided, Some guidance (timers, your status and enemy threats only), I choose what I want
          (a checkbox per category), or Just the notes (silent, coming-up list only).</li>
        <li><b>Size and opacity</b> sliders are in the settings panel (<kbd>Ctrl+Alt+Space</kbd>), with the voice switch.</li>
        <li><b>Locked by default</b>: outside the settings panel the overlay takes no clicks, so a stray click always reaches the game.</li>
        <li>It never takes keyboard focus, cannot be closed by accident (only through Quit in the tray menu) and restarts itself if a part of it stops.</li>
      </ul>

      <h2>How it gets its information</h2>
      <ul>
        <li>From Dota&apos;s own <b>Game State Integration</b>: the game sends its clock and your own hero&apos;s state to a program on your PC.
          The overlay does not read the game&apos;s memory or inject into it.</li>
        <li>The one thing it looks at on screen: in strategy time and at the start of the game it takes a screenshot of the top bar and
          matches the ten hero portraits, to fill in both teams. It does not record or watch the rest of your screen, and you can switch this off in the settings.</li>
        <li>It only receives what you can already see. It does not know enemy positions or enemy cooldowns: enemy timers start when
          you click them, and are estimates because enemy skill levels and items are not visible to it.</li>
        <li>Valve decides what tools are acceptable and that can change. This overlay stays with public information for that reason, but we cannot
          promise how any overlay is treated.</li>
        <li>Hero notes, builds, counters and draft suggestions come from the matches described on the <Link href="/data/">Data</Link> page.
          They are averages from high-level games, not a reading of the match you are in.</li>
      </ul>
    </div>
  );
}
