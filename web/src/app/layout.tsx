import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#0a0c0f" };

export const metadata: Metadata = {
  title: { default: "DOTA EDGE · Replay Studio", template: "%s · DOTA EDGE" },
  description: "Watch Dota 2 matches play out on the map. Open-source, non-commercial 2D replay viewer built from parsed replay data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <header className="top">
          <Link href="/" className="brand" aria-label="DOTA EDGE home">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 1 23 12 12 23 1 12Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M4.5 19.5 19.5 4.5" stroke="currentColor" strokeWidth="1.6" />
              <circle cx="8" cy="16" r="2.2" fill="#3ec46d" /><circle cx="16" cy="8" r="2.2" fill="#e0503c" />
            </svg>
            <span>DOTA EDGE</span>
          </Link>
          <nav><Link href="/">Replays</Link><Link href="/heroes/">Heroes</Link><Link href="/meta/">Meta</Link><Link href="/review/">Review</Link><Link href="/overlay/">Overlay</Link><Link href="/data/">Data</Link><Link href="/about/">About</Link></nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          Non-commercial fan project. Dota 2 is a trademark of Valve Corporation. Not affiliated with Valve.
        </footer>
      </body>
    </html>
  );
}
