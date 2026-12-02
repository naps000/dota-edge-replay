import Link from "next/link";
import { readSite } from "@/lib/site";
import HomeStart from "@/components/HomeStart";

export default function Home() {
  const site = readSite();
  const names = Object.fromEntries(site.meta.heroes.map((h) => [h.key, h.name]));
  const n = (v: number) => v.toLocaleString("en");
  return (
    <div className="index home">
      <section className="hero-band">
        <h1>Get better at Dota, <em>one game at a time</em></h1>
        <p>Prepare with what high-level players do on your hero, review your own game against them, then study the replays that show how.
          All in the browser, nothing to install.</p>
        <HomeStart names={names} />
      </section>

      <ol className="cycle">
        <li><Link href="/prepare/"><span>1</span><b>Prepare</b><p>Pick your role and heroes. See what is strong this patch, your hero&apos;s timings and power spikes, and who counters it.</p></Link></li>
        <li><Link href="/review/"><span>2</span><b>Review</b><p>Paste a match ID after a game and see where you fell behind the benchmark for your hero and role.</p></Link></li>
        <li><Link href="/replays/"><span>3</span><b>Study</b><p>Each weak spot links to high-level replays of that hero in that role, opened at the moment that matters.</p></Link></li>
      </ol>

      <dl className="facts">
        <div><dt>{n(site.totals.all)}</dt><dd>matches analysed</dd></div>
        <div><dt>{n(site.totals.replays)}</dt><dd>replays to study</dd></div>
        <div><dt>{site.totals.heroes}</dt><dd>hero guides</dd></div>
        <div><dt>{site.totals.patch}</dt><dd>patch</dd></div>
      </dl>
      <p className="mut more-links">Also here: <Link href="/heroes/">a guide for every hero</Link> and <Link href="/meta/">the meta by role</Link>.</p>
    </div>
  );
}
