import type { HudSnapshot } from "../types";
import { Mail } from "lucide-react";
import { Head, type HudSection } from "../parts";
import { NoticeIcon } from "../../noticeIcons";
import { isThisPc, noticesShownHere } from "../../thisPc";

/* ============================================================== Notices ===================== */
/*
  "Notify me" on the HUD (owner, 2026-09-30: "the mail icon or a HUD option"). What the app's mail
  icon collects — notable finds, records, phenomena, nearby points of interest and carriers — shown
  here for twenty seconds when it arrives, then left to the app's list. No sound here: the one sound
  is the app's record chime.

  "New" is what this page has seen arrive, not the notice's journal time: a notice already in the
  list when the overlay opens is not news. Nor is an older one that comes into the newest few because one of them was
  read in the app; where those few were all there are, one not seen before has just arrived, whatever its time (a find
  from EDDN carries the time it was made).
*/
const FRESH_MS = 20000;
const firstSeen: Record<string, number> = {};
let primed = false;
/** The latest time of any notice seen (ms). */
let newestAt = -Infinity;
/** The last list held every unread notice. */
let sawAll = false;

type Notice = NonNullable<HudSnapshot["notices"]>["items"][number];

function freshItems(d: HudSnapshot): Notice[] {
  // None are sent while the journals load: what the list holds is not known yet.
  if (!d.notices) {
    sawAll = false;
    return [];
  }
  // The EDDN watch's notices stay on the PC (owner 2026-12-01: "Do not show on phone"): a phone HUD leaves them out.
  const items = noticesShownHere(d.notices.items || []);
  const now = Date.now();
  // The list is newest first: one that arrived stands above those seen before. With none of those left, its time says.
  const firstKnown = items.findIndex((n) => n.id in firstSeen);
  const out: Notice[] = [];
  let latest = newestAt;
  items.forEach((n, i) => {
    const at = Date.parse(n.at);
    if (!(n.id in firstSeen)) {
      const arrived = primed && (sawAll || (firstKnown >= 0 ? i < firstKnown : !(at <= newestAt)));
      firstSeen[n.id] = arrived ? now : 0;
    }
    if (at > latest) latest = at;
    if (firstSeen[n.id] && now - firstSeen[n.id]! < FRESH_MS) out.push(n);
  });
  newestAt = latest;
  primed = true;
  sawAll = d.notices.unread === (d.notices.items?.length ?? 0);
  return out;
}

export function unreadCount(d: HudSnapshot | null | undefined): number {
  const n = d && d.notices;
  if (!n) return 0;
  if (!isThisPc()) return noticesShownHere(n.items || [], false).filter((x) => !x.read).length;
  return typeof n.unread === "number" ? n.unread : (n.items || []).length;
}

function Notices({ d }: { d: HudSnapshot }) {
  const fresh = freshItems(d);
  const unread = unreadCount(d);
  return (
    <>
      <Head
        title="Notices"
        status={
          <>
            <Mail className="hud-mail__ico" aria-hidden="true" />
            {unread + " unread"}
          </>
        }
      />
      <ul className="hud-list notices-list" data-f="list">
        {fresh.slice(0, 3).map((n) => (
          <li key={n.id} className={"notice notice--" + n.kind}>
            <span className="notice__icon">
              <NoticeIcon kind={n.kind} />
            </span>
            <span className="notice__text">
              <b>{n.title}</b>
              <small>{n.text}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="hud-note" data-f="note">
        {fresh.length ? "" : unread ? "Nothing new — the rest wait in the app's bell." : "Nothing new."}
      </p>
    </>
  );
}

export const notices: HudSection = {
  // What it reads of the snapshot: drawn again only when one of these changed (Panel.tsx; tests/hudSectionKeys.test.tsx).
  keys: ["notices"],
  title: "Notices",
  // Not through freshItems: a notice already in the first snapshot is not news, so nothing may be seen before it.
  initial: () => (
    <>
      <Head title="Notices" status="—" />
      <ul className="hud-list notices-list" data-f="list" />
      <p className="hud-note" data-f="note" />
    </>
  ),
  relevant: (d) => freshItems(d).length > 0,
  state: (d) => (freshItems(d).length ? "ok" : null),
  render: (d) => <Notices d={d} />,
  // Drawn again each second so a notice leaves when its twenty seconds are up: only while one is showing.
  ticks: (d) => freshItems(d).length > 0,
};
