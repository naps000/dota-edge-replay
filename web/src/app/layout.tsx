import type { Metadata } from "next";
import { Barlow_Condensed, Inter } from "next/font/google";
import Link from "next/link";
import "./globals.css";
import { readSite } from "@/lib/site";
import Nav from "@/components/Nav";
import { Mark } from "@/components/Brand";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const disp = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-disp", display: "swap" });

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#06080b" };

export const metadata: Metadata = {
  metadataBase: new URL("https://d2edge.com"),
  title: { default: "DOTA EDGE · Prepare, review, study", template: "%s · DOTA EDGE" },
  description: "Prepare with what high-level Dota 2 players do on your hero, review your own game against them, and study the replays that show how.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const site = readSite();
  return (
    <html lang="en" className={`${inter.variable} ${disp.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="brand" aria-label="DOTA EDGE home">
            <Mark size={26} />
            <span>DOTA<b>EDGE</b></span>
          </Link>
          <Nav />
        </header>
        <main>{children}</main>
        <footer className="foot">
          <p className="footnav"><Link href="/data/">Data</Link><Link href="/about/">About</Link><Link href="/overlay/">In-game overlay (separate add-on)</Link></p>
          <p>Patch {site.totals.patch || "?"} · {site.totals.all.toLocaleString("en")} matches analysed · newest match {site.totals.newest_match || "?"} · data built {site.totals.built || "?"}</p>
          <p>Non-commercial fan project. Dota 2 is a trademark of Valve Corporation. Not affiliated with Valve.</p>
        </footer>
      </body>
    </html>
  );
}
