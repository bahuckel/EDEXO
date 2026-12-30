/**
 * "in deployment" behind a new station's name: until the game's weekly restart it lists its services though not all of
 * them are open. `until` is that restart; nothing is shown once it is over.
 */
export function DeployingBadge({ until }: { until?: string | null }) {
  const at = until ? Date.parse(until) : NaN;
  if (!(at > Date.now())) return null;
  const when = new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <span className="eng-badge is-mid" title={`A new station: some of the services it lists, Vista Genomics for one, can still be closed. That ends with the game's weekly restart, ${when}.`}>
      in deployment
    </span>
  );
}
