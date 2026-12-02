"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LINKS } from "@/components/Nav";

// Phone menu: the four steps people use most sit in a bar at the bottom of the screen, within reach of a thumb;
// everything else opens from More. Shown on phones only (see globals.css).
export default function TabBar() {
  const path = usePathname() || "/", [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  const on = (roots: string[]) => roots.some((r) => path.startsWith(r));
  const main = LINKS.slice(0, 4), more = LINKS.slice(4);
  return (
    <>
      {open && (
        <div className="sheet" onClick={() => setOpen(false)}>
          <nav aria-label="More" onClick={(e) => e.stopPropagation()}>
            {more.map(([href, label, roots]) => <Link key={href} href={href} aria-current={on(roots) ? "page" : undefined}>{label}</Link>)}
            <span className="navsoon" aria-disabled="true">Teams<i>Private</i></span>
          </nav>
        </div>
      )}
      <nav className="tabbar" aria-label="Main">
        {main.map(([href, label, roots]) => <Link key={href} href={href} aria-current={on(roots) ? "page" : undefined}>{label}</Link>)}
        <button aria-expanded={open} aria-current={more.some(([, , roots]) => on(roots)) ? "page" : undefined} onClick={() => setOpen(!open)}>More</button>
      </nav>
    </>
  );
}
