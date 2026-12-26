/**
 * Options › Look: the app drawn as Classic, Holo or Nebula (uiStyle.ts). Kept per PC.
 */
import { UI_STYLES, setUiStyle, useUiStyle } from "../uiStyle";
import { OptionChoice, OptionRow } from "./OptionParts";

const STYLES = UI_STYLES.map((s) => ({ key: s.style, label: s.label, note: s.note }));

export function InterfaceStyleSetting() {
  const style = useUiStyle();
  const current = STYLES.find((s) => s.key === style) ?? STYLES[0]!;
  return (
    <OptionRow label="Interface style" note={current.note}>
      <OptionChoice label="Interface style" choices={STYLES} value={style} onPick={setUiStyle} />
    </OptionRow>
  );
}
