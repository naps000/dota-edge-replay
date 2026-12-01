import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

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
          <nav><Link href="/">Matches</Link><Link href="/about/">About &amp; credits</Link></nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          Non-commercial fan project. Dota 2 and all related assets and trademarks are property of Valve Corporation. Not affiliated with or endorsed by Valve.
        </footer>
      </body>
    </html>
  );
}
