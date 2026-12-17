import type { Metadata } from "next";
import { Barlow_Condensed, Inter } from "next/font/google";
import Link from "next/link";
import "./globals.css";
import { readSite } from "@/lib/site";
import Nav from "@/components/Nav";
import TabBar from "@/components/TabBar";
import { Mark } from "@/components/Brand";
import Script from "next/script";
import { SITE, SITE_NAME, jsonLd } from "@/lib/seo";
import { EXT, LICENSE_URL, REPO, liquipedia, opendota, valve } from "@/lib/sources";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const disp = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-disp", display: "swap" });

export const viewport = { width: "device-width", initialScale: 1, themeColor: "#06080b" };

const DESCRIPTION = "Free Dota 2 coaching from data: prepare with what Immortal and pro players do on your hero, review your own match against them, and study replays with the reasoning behind every smoke, fight and Roshan.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "DOTA EDGE · Dota 2 replay analysis, hero guides and match review", template: "%s · DOTA EDGE" },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: ["Dota 2", "Dota 2 replay analysis", "Dota 2 hero guides", "Dota 2 match review", "Dota 2 meta", "patch 7.42a", "Immortal", "item timings", "last hit benchmarks", "draft counters"],
  alternates: { canonical: "./" },   // each page is its own canonical address (with the trailing slash)
  openGraph: { type: "website", siteName: SITE_NAME, locale: "en_US", url: "./", title: "DOTA EDGE · Get better at Dota, one game at a time", description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: "DOTA EDGE · Get better at Dota, one game at a time", description: DESCRIPTION },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-snippet": -1, "max-image-preview": "large", "max-video-preview": -1 } },
  category: "games",
  // Set GOOGLE_SITE_VERIFICATION on the Vercel project to prove ownership in Google Search Console.
  verification: process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : undefined,
};

// What the site is, for search engines and answer engines.
const SITE_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": `${SITE}/#site`, url: `${SITE}/`, name: SITE_NAME, description: DESCRIPTION, inLanguage: "en",
      potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${SITE}/players/?q={search_term_string}` }, "query-input": "required name=search_term_string" } },
    { "@type": "Organization", "@id": `${SITE}/#org`, name: SITE_NAME, url: `${SITE}/`, logo: `${SITE}/apple-icon.png`, sameAs: [REPO] },
    { "@type": "WebApplication", name: SITE_NAME, url: `${SITE}/`, applicationCategory: "GameApplication", operatingSystem: "Any", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, isAccessibleForFree: true, license: LICENSE_URL,
      description: "Dota 2 preparation, match review and replay study built from Immortal, Divine and professional games." },
  ],
};


const GA = /^G-[A-Z0-9]+$/.test(process.env.NEXT_PUBLIC_GA_ID || "") ? process.env.NEXT_PUBLIC_GA_ID : "";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const site = readSite();
  return (
    <html lang="en" className={`${inter.variable} ${disp.variable}`}>
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(SITE_LD) }} />
        {GA && (   /* Google tag: only loaded when NEXT_PUBLIC_GA_ID is set on the Vercel project */
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA}`} strategy="afterInteractive" />
            <Script id="gtag" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA}');`}</Script>
          </>
        )}
        <header className="top">
          <Link href="/" className="brand" aria-label="DOTA EDGE home">
            <Mark size={26} />
            <span>DOTA<b>EDGE</b></span>
          </Link>
          <Nav />
        </header>
        <main>{children}</main>
        <footer className="foot">
          <p className="footnav"><Link href="/data/">Data</Link><Link href="/about/">About</Link><Link href="/about/#sources">Sources</Link><a href={REPO} {...EXT}>Source code</a></p>
          <p className="footsrc">Data from <a href={opendota.home} {...EXT}>OpenDota</a> · replays and game art from <a href={valve.home} {...EXT}>Valve</a> · tournament
            and hero background on <a href={liquipedia.home} {...EXT}>Liquipedia</a> · open source under the <a href={LICENSE_URL} {...EXT}>MIT license</a></p>
          <p>Patch {site.totals.patch || "?"} · {site.totals.all.toLocaleString("en")} matches analysed · newest match {site.totals.newest_match || "?"} · data built {site.totals.built || "?"}</p>
          <p>Non-commercial fan project. Dota 2 is a trademark of Valve Corporation. Not affiliated with Valve, OpenDota or Liquipedia.</p>
        </footer>
        <TabBar />
      </body>
    </html>
  );
}
