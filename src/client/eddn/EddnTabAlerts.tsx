/**
 * Alerts on the main screen for the EDDN watch tab's search (docs/plan-01122026-eddn-watch.md §4b; owner, 2026-12-01:
 * "notify on the main screen only when its tab is opened (even if its not clicked)"). Mounted with the header, so it
 * runs while the tab is in the strip whether or not it was ever brought to the front (a tab's screen only starts when
 * first shown); nothing runs while the tab is closed, the alerts are unticked or there is no search. Each new match is
 * a toast; more than three in one look are told as one line. Matches from before the alerts started are not told.
 */
import { useEffect } from "react";
import { useToast } from "../ui/feedback";
import { fetchEddnFeed } from "./eddnFeedClient";
import { useEddnTab } from "./eddnTabStore";

export const EDDN_ALERT_EVERY_MS = 5000;
const AT_ONCE = 3;

export function EddnTabAlerts({ open }: { open: boolean }) {
  const tab = useEddnTab();
  const toast = useToast();
  const query = tab.query.trim();
  const live = open && tab.alerts && query.length > 0;
  useEffect(() => {
    if (!live) return;
    let alive = true;
    let last: number | null = null;
    const look = async () => {
      // The first look only notes where the list stands: what was seen before is in the tab, not news.
      const p = await fetchEddnFeed(query, last ?? 0, last == null ? 1 : 20);
      if (!alive || !p) return;
      const first = last == null;
      last = p.last;
      if (first || !p.matched) return;
      for (const r of p.rows.slice(0, AT_ONCE).reverse()) {
        const far = r.distanceLy != null ? `, ${Math.round(r.distanceLy).toLocaleString("en-US")} ly` : "";
        toast.info(`EDDN: ${r.text} — ${r.body ?? r.system ?? "a system"}${far}`);
      }
      if (p.matched > AT_ONCE)
        toast.info(`EDDN: ${(p.matched - AT_ONCE).toLocaleString("en-US")} more for “${query}” — see the EDDN watch tab`);
    };
    void look();
    const t = setInterval(() => void look(), EDDN_ALERT_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [live, query, toast]);
  return null;
}
