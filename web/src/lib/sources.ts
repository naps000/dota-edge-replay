// Where the site's data comes from, and where to read more. One place for every outside address, so pages agree.
// Safe to import from client components: plain strings and functions only.

export const REPO = "https://github.com/naps000/dota-edge-replay";
export const LICENSE_URL = `${REPO}/blob/main/LICENSE`;

const WIKI = "https://liquipedia.net/dota2";

export const liquipedia = {
  home: `${WIKI}/Main_Page`,
  // Hero pages are named after the hero, with underscores for spaces ("Nature's_Prophet", "Anti-Mage").
  hero: (name: string) => `${WIKI}/${encodeURIComponent(name.trim().replace(/ /g, "_"))}`,
  // Teams and tournaments are spelled many ways, so go through the wiki's own search: an exact title opens the page, anything else lists matches.
  search: (q: string) => `${WIKI}/index.php?search=${encodeURIComponent(q.trim())}`,
};

export const opendota = {
  home: "https://www.opendota.com/",
  match: (id: string | number) => `https://www.opendota.com/matches/${id}`,
  hero: (id: string | number) => `https://www.opendota.com/heroes/${id}`,
  player: (id: string | number) => `https://www.opendota.com/players/${id}`,
};

export const valve = {
  home: "https://www.dota2.com/home",
  heroes: "https://www.dota2.com/heroes",
  patches: "https://www.dota2.com/patches",
  company: "https://www.valvesoftware.com/",
  // dota2.com names a hero page after the hero in lower case without spaces ("anti-mage", "nature'sprophet").
  hero: (name: string) => `https://www.dota2.com/hero/${encodeURI(name.trim().toLowerCase().replace(/\s+/g, ""))}`,
};

// The four things the site stands on, in the order they are credited everywhere.
export const SOURCES: { key: string; name: string; href: string; does: string }[] = [
  { key: "opendota", name: "OpenDota", href: opendota.home, does: "Match details, ranked match samples and the public player and hero stats." },
  { key: "valve", name: "Valve", href: valve.home, does: "Dota 2 itself: the replay files every map view is parsed from, and the hero, item and map art." },
  { key: "liquipedia", name: "Liquipedia", href: liquipedia.home, does: "Background on tournaments, teams and heroes. Pro replays and hero pages link to it." },
  { key: "code", name: "Open source", href: REPO, does: "The site, the replay parser and the data pipeline are public on GitHub under the MIT license." },
];

export const EXT = { target: "_blank", rel: "noopener noreferrer" } as const;
export const EXT_SEARCH = { target: "_blank", rel: "nofollow noopener noreferrer" } as const;
