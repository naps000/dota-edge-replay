"use client";

// Shown when OpenDota is rate limiting us or down. Errors are not cached, so a retry fetches fresh data.
export default function OdError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="panel od-empty">
      <h1>OpenDota did not answer</h1>
      <p className="mut">{error.message && !error.message.startsWith("An error occurred") ? error.message : "The public stats source is busy or unreachable."} Nothing is wrong with your request; this usually clears in a minute.</p>
      <button onClick={reset}>Try again</button>
    </div>
  );
}
