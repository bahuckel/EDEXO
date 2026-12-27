/**
 * Options › Look: the artwork behind the header, from the whole turning picture down to none, and whose colours it
 * wears. Kept per PC (every window of the app follows).
 */
import { HEADER_ART_COLOURS, HEADER_ART_MODES, setHeaderArtColours, setHeaderArtMode, useHeaderArtColours, useHeaderArtMode } from "../headerArt/mode";
import { useMotionLevel } from "../motion";
import { OptionChoice, OptionRow } from "./OptionParts";

const MODES = HEADER_ART_MODES.map((m) => ({ key: m.mode, label: m.label, note: m.note }));
const COLOURS = HEADER_ART_COLOURS.map((c) => ({ key: c.colours, label: c.label, note: c.note }));

export function HeaderPictureSetting() {
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  const motion = useMotionLevel();
  const current = MODES.find((m) => m.key === mode) ?? MODES[0]!;
  const worn = COLOURS.find((c) => c.key === colours) ?? COLOURS[0]!;
  const what = mode === "turning" && motion !== "full" ? "the sky turns under Motion: Full only; it stands still now" : current.note;
  const landscape = mode === "turning" || mode === "still";
  return (
    <>
      <OptionRow label="Header picture" note={landscape ? `${what}. Right-click the picture to copy or save it` : what}>
        <OptionChoice label="Header picture" choices={MODES} value={mode} onPick={setHeaderArtMode} />
      </OptionRow>
      {mode === "off" ? null : (
        <OptionRow label="Its colours" note={worn.note}>
          <OptionChoice label="Header picture colours" choices={COLOURS} value={colours} onPick={setHeaderArtColours} />
        </OptionRow>
      )}
    </>
  );
}
