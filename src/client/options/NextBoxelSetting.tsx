/**
 * Options › Look: the next boxel line in the main screen's header.
 */
import { useNextBoxelInHeader } from "../nextBoxelSetting";
import { OptionSwitch } from "./OptionParts";

export function NextBoxelSetting() {
  const [on, setOn] = useNextBoxelInHeader();
  return (
    <OptionSwitch
      label="Next boxel in the header"
      note="the boxel within 500 ly likely to pay most in first footfalls per jump"
      checked={on}
      onChange={setOn}
    />
  );
}
