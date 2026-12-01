/**
 * A system's predicted arrival star in the galaxy map (owner 2026-12-01, docs/plan-01122026-procgen-checks.md, Options
 * → Star predictions "All stars"): on the selected system's card and the hover tip, where no main star is known.
 * Asked of the server once per name (GET /api/procgen/star; it answers nothing unless the setting is "All stars"),
 * kept a minute so a mouse moving over the map does not ask again.
 */
import { useEffect, useState } from "react";
import type { PredictedStarDTO } from "@shared/boxel";

interface Answer {
  predicted: PredictedStarDTO | null;
  shown: string | null;
  why: string | null;
}

const KEEP_MS = 60_000;
const cache = new Map<string, { at: number; answer: Answer | null }>();
const asking = new Map<string, Promise<Answer | null>>();

function ask(name: string, ordinal: number | null): Promise<Answer | null> {
  const key = `${name}|${ordinal ?? ""}`;
  const had = cache.get(key);
  if (had && Date.now() - had.at < KEEP_MS) return Promise.resolve(had.answer);
  const running = asking.get(key);
  if (running) return running;
  const p = fetch(`/api/procgen/star?name=${encodeURIComponent(name)}${ordinal != null ? `&i=${ordinal}` : ""}`)
    .then((r) => (r.ok ? (r.json() as Promise<{ ok: boolean; mode?: string } & Partial<Answer>>) : null))
    .then((j) => {
      const answer = j?.ok && j.mode === "all" && j.predicted ? { predicted: j.predicted, shown: j.shown ?? null, why: j.why ?? null } : null;
      cache.set(key, { at: Date.now(), answer });
      if (cache.size > 500) cache.delete(cache.keys().next().value!);
      return answer;
    })
    .catch(() => null)
    .finally(() => asking.delete(key));
  asking.set(key, p);
  return p;
}

/** Forget the answers (a test; the setting changed). */
export function forgetPredictedStars(): void {
  cache.clear();
}

/**
 * The predicted star, or nothing: not "All stars", not a procedural name, or no rule for its mass code. `delayMs`: wait
 * this long before asking (the hover tip, so a mouse passing over does not ask).
 */
export function PredictedStar({
  name,
  ordinal = null,
  delayMs = 0,
  className,
}: {
  name: string;
  /** A galaxy index dot's ordinal: its recorded main star wins (then nothing is shown). */
  ordinal?: number | null;
  delayMs?: number;
  className?: string;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    let live = true;
    setAnswer(null);
    const t = setTimeout(() => {
      void ask(name, ordinal).then((a) => {
        if (live) setAnswer(a);
      });
    }, delayMs);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [name, ordinal, delayMs]);
  if (!answer?.shown) return null;
  return (
    <span className={className ?? "g3d-predicted-star"} title={answer.why ?? undefined}>
      Main star ≈ {answer.shown} · predicted
    </span>
  );
}
