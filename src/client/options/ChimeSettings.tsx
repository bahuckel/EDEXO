/**
 * Options → Notices → Sounds (plan 1.4.5 §4k; owner 2026-12-05: "add a volume slider, ring on custom occasions,
 * records, GGGs, notices bar, everything you can think of but structured in drawers"): the chime on or off, its volume,
 * the sound, and a drawer per group of occasions where each is off, the chosen sound or a sound of its own. Every sound
 * has a ▶ that plays it at once, chime on or off. Rings only in this PC's window.
 */
import { useEffect, useState } from "react";
import {
  CHIME_GROUPS,
  CHIME_OCCASIONS,
  CHIME_SOUNDS,
  DEFAULT_CHIME_FOR,
  DEFAULT_CHIME_SOUND,
  DEFAULT_CHIME_VOLUME,
  isChimeChoice,
  type ChimeChoice,
  type ChimeOccasion,
  type ChimeSound,
} from "@shared/noticeSounds";
import type { NotifyPrefsDTO } from "@shared/notices";
import { FoldPanel } from "../ui/Fold";
import { playChimeSound } from "../noticeSoundPlayer";

export interface ChimePatch {
  chime?: boolean;
  chimeSound?: ChimeSound;
  chimeVolume?: number;
  chimeFor?: Partial<Record<ChimeOccasion, ChimeChoice>>;
}

const soundLabel = (k: ChimeSound) => CHIME_SOUNDS.find((s) => s.key === k)?.label ?? k;

/** The drawer's one-line summary: off, or the sound, the volume and how many occasions ring. */
export function chimeSummary(p: NotifyPrefsDTO): string {
  if (!p.chime) return "off";
  const ringing = CHIME_OCCASIONS.filter((o) => (p.chimeFor?.[o.key] ?? DEFAULT_CHIME_FOR[o.key]) !== "off").length;
  return `${soundLabel(p.chimeSound ?? DEFAULT_CHIME_SOUND).toLowerCase()} · ${p.chimeVolume ?? DEFAULT_CHIME_VOLUME} % · ${ringing} of ${CHIME_OCCASIONS.length} occasions`;
}

function PlayButton({ sound, volume, label }: { sound: ChimeSound; volume: number; label: string }) {
  return (
    <button
      type="button"
      className="btn-small ui-btn ui-btn--secondary ui-btn--sm options-chime-sound__play"
      aria-label={`Play ${label}`}
      title={`Play ${label}`}
      onClick={() => playChimeSound(sound, volume)}
    >
      ▶
    </button>
  );
}

export function ChimeSettings({ p, busy, save }: { p: NotifyPrefsDTO; busy: boolean; save: (patch: ChimePatch) => void }) {
  const sound = p.chimeSound ?? DEFAULT_CHIME_SOUND;
  const saved = p.chimeVolume ?? DEFAULT_CHIME_VOLUME;
  // The slider moves freely; the setting is saved when it is let go (not one request per step).
  const [volume, setVolume] = useState(saved);
  useEffect(() => setVolume(saved), [saved]);
  const commitVolume = () => {
    if (volume !== saved) save({ chimeVolume: volume });
  };
  const choiceOf = (k: ChimeOccasion): ChimeChoice => p.chimeFor?.[k] ?? DEFAULT_CHIME_FOR[k];

  return (
    <>
      <div className="options-notify-grid">
        <label className="options-toggle">
          <input type="checkbox" checked={p.chime} disabled={busy} onChange={(ev) => save({ chime: ev.target.checked })} />
          <span>Ring a chime for new notices (this PC only)</span>
        </label>
        <label className="options-toggle options-chime-volume" title="Every sound, the previews too">
          <span>Volume</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={volume}
            disabled={busy}
            aria-label="Chime volume"
            onChange={(ev) => setVolume(Number(ev.target.value))}
            onPointerUp={commitVolume}
            onKeyUp={commitVolume}
            onBlur={commitVolume}
          />
          <span className="dim tiny options-chime-volume__pc">{volume} %</span>
        </label>
      </div>

      <p className="dim tiny options-notify-sub">Sound (▶ plays it here, chime on or off)</p>
      <div className="options-notify-grid" role="radiogroup" aria-label="Chime sound">
        {CHIME_SOUNDS.map((snd) => (
          <span key={snd.key} className="options-toggle options-chime-sound" title={snd.hint}>
            <label>
              <input
                type="radio"
                name="chime-sound"
                checked={sound === snd.key}
                disabled={busy}
                onChange={() => save({ chimeSound: snd.key })}
              />
              <span>{snd.label}</span>
            </label>
            <PlayButton sound={snd.key} volume={volume} label={snd.label} />
          </span>
        ))}
      </div>

      <p className="dim tiny options-notify-sub">When it rings: off, the sound above, or a sound of its own</p>
      {CHIME_GROUPS.map((g) => {
        const occ = CHIME_OCCASIONS.filter((o) => o.group === g.key);
        const on = occ.filter((o) => choiceOf(o.key) !== "off").length;
        return (
          <FoldPanel
            key={g.key}
            foldKey={`options-chime-${g.key}`}
            defaultOpen={false}
            className="options-notify-section options-chime-group"
            title={g.label}
            summary={on ? `${on} of ${occ.length} ring` : "silent"}
          >
            <div className="options-chime-rows">
              {occ.map((o) => {
                const c = choiceOf(o.key);
                const plays: ChimeSound = c === "off" || c === "default" ? sound : c;
                return (
                  <div key={o.key} className="options-chime-row">
                    <span>{o.label}</span>
                    <select
                      value={c}
                      disabled={busy}
                      aria-label={`Chime for ${o.label}`}
                      onChange={(ev) => {
                        const v = ev.target.value;
                        if (isChimeChoice(v)) save({ chimeFor: { [o.key]: v } });
                      }}
                    >
                      <option value="off">Off</option>
                      <option value="default">The sound above ({soundLabel(sound)})</option>
                      {CHIME_SOUNDS.map((snd) => (
                        <option key={snd.key} value={snd.key}>
                          {snd.label}
                        </option>
                      ))}
                    </select>
                    <PlayButton sound={plays} volume={volume} label={`${o.label}: ${soundLabel(plays)}`} />
                  </div>
                );
              })}
            </div>
          </FoldPanel>
        );
      })}
    </>
  );
}
