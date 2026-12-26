/**
 * Options › Look: the EDEXO font (the default) or Bahnschrift. Kept per PC (every window of the app, the launcher and
 * the HUD follow).
 */
import { useSyncExternalStore } from "react";
import { setUiFont, uiFont, UI_FONT_EVENT, type UiFont } from "../uiFont";
import { OptionChoice, OptionRow, type Choice } from "./OptionParts";

const FONTS: readonly Choice<UiFont>[] = [
  { key: "edexo", label: "EDEXO", note: "the app's own face: squarer and a little wider, the same on every PC" },
  { key: "classic", label: "Classic", note: "Bahnschrift, the Windows face the app used before 1.3.1" },
];

function useUiFont(): UiFont {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(UI_FONT_EVENT, cb);
      return () => window.removeEventListener(UI_FONT_EVENT, cb);
    },
    uiFont,
    () => "edexo",
  );
}

export function FontSetting() {
  const font = useUiFont();
  const current = FONTS.find((f) => f.key === font) ?? FONTS[0]!;
  return (
    <OptionRow label="Font" note={current.note}>
      <OptionChoice label="Font" choices={FONTS} value={font} onPick={setUiFont} />
    </OptionRow>
  );
}
