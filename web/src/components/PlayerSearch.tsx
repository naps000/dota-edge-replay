// Plain GET form, so it works without client JS: /players/?q=...
export default function PlayerSearch({ q = "", big = false }: { q?: string; big?: boolean }) {
  return (
    <form action="/players/" method="get" className={`od-search${big ? " big" : ""}`} role="search">
      <input name="q" defaultValue={q} placeholder="Player name, Steam ID, or profile link" aria-label="Search players" autoComplete="off" required minLength={2} />
      <button type="submit">Search</button>
    </form>
  );
}
