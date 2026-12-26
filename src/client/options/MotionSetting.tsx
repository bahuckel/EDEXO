/**
 * Options › Look: how much the app moves. Kept per PC (every window of the app follows). The effects each have their own
 * switch; they play only under Full.
 */
import {
  MOTION_FX,
  setFxSwitchedOn,
  setMotionLevel,
  useFxSwitch,
  useMotionLevel,
  type MotionFx,
  type MotionLevel,
} from "../motion";
import { OptionChoice, OptionMore, OptionRow, OptionSwitch, type Choice } from "./OptionParts";

const LEVELS: readonly Choice<MotionLevel>[] = [
  { key: "full", label: "Full", note: "panels, pop-ups and menus fade and slide in and out; moved rows slide" },
  { key: "reduced", label: "Reduced", note: "fades only, nothing slides" },
  { key: "off", label: "Off", note: "every change is instant" },
];

export function MotionSetting() {
  const level = useMotionLevel();
  const current = LEVELS.find((l) => l.key === level) ?? LEVELS[0]!;
  return (
    <>
      <OptionRow label="Motion" note={current.note}>
        <OptionChoice label="Motion" choices={LEVELS} value={level} onPick={setMotionLevel} />
      </OptionRow>
      <OptionMore title="Single effects" summary={level === "full" ? undefined : "play under Full only"}>
        <div role="group" aria-label="Motion effects">
          {MOTION_FX.map((f) => (
            <FxSwitch key={f.fx} fx={f.fx} label={f.label} note={f.note} />
          ))}
        </div>
      </OptionMore>
    </>
  );
}

function FxSwitch({ fx, label, note }: { fx: MotionFx; label: string; note: string }) {
  const on = useFxSwitch(fx);
  return <OptionSwitch label={label} note={note} checked={on} onChange={(v) => setFxSwitchedOn(fx, v)} />;
}
