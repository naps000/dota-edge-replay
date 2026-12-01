import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#0d1117" };

export const metadata: Metadata = {
  title: "DOTA EDGE Replay Studio",
  description: "Open-source, non-commercial 2D Dota 2 replay viewer built from parsed replay data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">DOTA EDGE <span>Replay Studio</span></Link>
          <nav><Link href="/">Replays</Link><Link href="/about/">About</Link></nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          Non-commercial fan project. Dota 2 is a trademark of Valve Corporation. Not affiliated with Valve.
        </footer>
      </body>
    </html>
  );
}
