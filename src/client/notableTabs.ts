/**
 * The notable bodies without biology among the body tabs ("+ Notable"): each at its own place in the order that is
 * set, not in a group of their own at the end, where the Scan route had to be put together from two lists.
 */
import type { BodyComputed, NotableBodyInfo, ShipProximityDTO } from "@shared/types";
import { bodyExpectedCredits, bodyProfitValue, type BodySortMode } from "@shared/bodySort";

export type StripCard = { bodies: BodyComputed[] } | { notable: NotableBodyInfo };
export interface StripSection {
  key: string;
  label: string | null;
  cards: StripCard[];
}

export interface NotablePlaces {
  mode: BodySortMode;
  /** The Scan route's stops, by body key. */
  route?: readonly string[];
  proximity?: ShipProximityDTO | null;
  /** A notable body's scan value, when it is known. */
  value?: (bodyId: number) => number | null;
  /** Whether a body has something the exobiology filter shows; those without stay behind everything. */
  matches?: (b: BodyComputed) => boolean;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const notableKey = (n: NotableBodyInfo): string => `${n.systemAddress}:${n.bodyId}`;

/** How far on in the order a body and a notable one are: the smaller first. Null: an order by name. */
function ranks(p: NotablePlaces): { body: (b: BodyComputed) => number; notable: (n: NotableBodyInfo) => number } | null {
  if (p.mode === "route") {
    const stop = new Map((p.route ?? []).map((k, i) => [k, i]));
    return { body: (b) => stop.get(b.state.key) ?? Infinity, notable: (n) => stop.get(notableKey(n)) ?? Infinity };
  }
  if (p.mode === "closest") {
    const ls = p.proximity?.distanceLsByBodyKey ?? {};
    return { body: (b) => ls[b.state.key] ?? Infinity, notable: (n) => ls[notableKey(n)] ?? Infinity };
  }
  if (p.mode === "profit" || p.mode === "expected") {
    const of = p.mode === "profit" ? bodyProfitValue : bodyExpectedCredits;
    return { body: (b) => -of(b), notable: (n) => -(p.value?.(n.bodyId) ?? 0) };
  }
  return null;
}

/** The strip's sections with `notables` (none of them a body tab already) put in. The bodies keep the order they have. */
export function withNotables(
  sections: readonly { key: string; label: string | null; hostCards: BodyComputed[][] }[],
  notables: readonly NotableBodyInfo[],
  places: NotablePlaces,
): StripSection[] {
  const out: StripSection[] = sections.map((s) => ({ key: s.key, label: s.label, cards: s.hostCards.map((bodies) => ({ bodies })) }));
  if (!notables.length) return out;
  if (!out.length) out.push({ key: "notable", label: null, cards: [] });
  const rank = ranks(places);
  const byName = (a: NotableBodyInfo, b: NotableBodyInfo) => collator.compare(a.bodyLabelShort, b.bodyLabelShort);
  const sorted = [...notables].sort((a, b) => {
    const [x, y] = rank ? [rank.notable(a), rank.notable(b)] : [0, 0];
    return x === y ? byName(a, b) : x - y;
  });
  const counts = (c: StripCard): c is { bodies: BodyComputed[] } => "bodies" in c && (!places.matches || c.bodies.some(places.matches));

  for (const n of sorted) {
    if (places.mode === "system") {
      // Behind the nearest name before its own, wherever that star's group stands in the strip.
      let best: { cards: StripCard[]; at: number; name: string } | null = null;
      for (const { cards } of out)
        cards.forEach((c, at) => {
          if ("bodies" in c && !counts(c)) return;
          const name = "bodies" in c ? c.bodies[0]!.tabLabel : c.notable.bodyLabelShort;
          if (collator.compare(name, n.bodyLabelShort) <= 0 && (!best || collator.compare(name, best.name) >= 0)) best = { cards, at, name };
        });
      const { cards, at } = (best as { cards: StripCard[]; at: number } | null) ?? { cards: out[0]!.cards, at: -1 };
      cards.splice(at + 1, 0, { notable: n });
      continue;
    }
    const cards = out[0]!.cards;
    const mine = rank?.notable(n) ?? 0;
    let at = cards.findIndex((c) => {
      if (!("bodies" in c)) return false;
      if (!counts(c)) return true;
      return rank ? rank.body(c.bodies[0]!) > mine : collator.compare(c.bodies[0]!.tabLabel, n.bodyLabelShort) > 0;
    });
    if (at < 0) at = cards.length;
    cards.splice(at, 0, { notable: n });
  }
  return out;
}
