/**
 * Options › Exobiology: what a body must be worth per species before the system map marks it with + or ++.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fmtCrExact } from "@shared/format";
import { EXO_MAP_CR_MAX, EXO_MAP_CR_MIN, EXO_MAP_CR_STEP, EXO_MAP_PLUS_SLIDER_MAX } from "../lsPrefs";
import { useToast } from "../ui/feedback";
import { OptionGroup, OptionRow } from "./OptionParts";
import { postSetting } from "./postSetting";

/** A slider is saved when it has stood still this long, or when Options closes. */
const SAVE_AFTER_MS = 320;

export function MapMarksSetting({ plusMinCr, plusPlusMinCr }: { plusMinCr: number; plusPlusMinCr: number }) {
  const toast = useToast();
  const [plus, setPlus] = useState(plusMinCr);
  const [plusPlus, setPlusPlus] = useState(plusPlusMinCr);
  const timer = useRef<number | null>(null);
  const pending = useRef<{ p: number; pp: number } | null>(null);

  const save = useCallback(
    (p: number, pp: number) => {
      void postSetting("/api/settings/exo-map-tiers", { plusMinCr: p, plusPlusMinCr: pp }).then((r) => {
        if (!r.ok) toast.error(r.error ?? "Could not save the map marks.");
      });
    },
    [toast],
  );

  useEffect(
    () => () => {
      if (timer.current != null) window.clearTimeout(timer.current);
      timer.current = null;
      if (pending.current) save(pending.current.p, pending.current.pp);
      pending.current = null;
    },
    [save],
  );

  useEffect(() => {
    setPlus(Math.min(plusMinCr, EXO_MAP_PLUS_SLIDER_MAX));
    setPlusPlus(plusPlusMinCr);
  }, [plusMinCr, plusPlusMinCr]);

  const saveSoon = (p: number, pp: number) => {
    pending.current = { p, pp };
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      const cur = pending.current;
      pending.current = null;
      if (cur) save(cur.p, cur.pp);
    }, SAVE_AFTER_MS);
  };

  const plusNow = Math.min(plus, EXO_MAP_PLUS_SLIDER_MAX);
  const plusPlusMin = Math.min(EXO_MAP_CR_MAX, Math.ceil((plus + 1) / EXO_MAP_CR_STEP) * EXO_MAP_CR_STEP);
  const plusPlusNow = Math.max(plusPlusMin, plusPlus);

  return (
    <OptionGroup
      title="Marks on the system map"
      help={
        <p>
          A planet gets a <strong>+</strong> when a species expected there sells for at least the first value, and{" "}
          <strong>++</strong> instead when one reaches the second, so the better finds stand out. The second always
          stays above the first.
        </p>
      }
    >
      <OptionRow label="+ from this much" labelFor="exo-tier-plus" note={fmtCrExact(plusNow)}>
        <input
          id="exo-tier-plus"
          className="opt-range"
          type="range"
          min={EXO_MAP_CR_MIN}
          max={EXO_MAP_PLUS_SLIDER_MAX}
          step={EXO_MAP_CR_STEP}
          value={plusNow}
          onChange={(ev) => {
            const p = Number(ev.target.value);
            const pp = plusPlus > p ? plusPlus : Math.min(EXO_MAP_CR_MAX, p + EXO_MAP_CR_STEP);
            setPlus(p);
            setPlusPlus(pp);
            saveSoon(p, pp);
          }}
        />
      </OptionRow>
      <OptionRow label="++ from this much" labelFor="exo-tier-plusplus" note={fmtCrExact(plusPlusNow)}>
        <input
          id="exo-tier-plusplus"
          className="opt-range"
          type="range"
          min={plusPlusMin}
          max={EXO_MAP_CR_MAX}
          step={EXO_MAP_CR_STEP}
          value={plusPlusNow}
          onChange={(ev) => {
            const pp = Math.max(plusPlusMin, Math.min(EXO_MAP_CR_MAX, Math.round(Number(ev.target.value) / EXO_MAP_CR_STEP) * EXO_MAP_CR_STEP));
            setPlusPlus(pp);
            saveSoon(plus, pp);
          }}
        />
      </OptionRow>
    </OptionGroup>
  );
}
