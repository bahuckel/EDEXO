/*
  The line of the route being flown, right whenever the map is in front: a re-plot, an arrival or a Stop (the HUD,
  another window) is drawn with every drawer closed too. What the line becomes is worked out in neutronKept.ts.
*/
import { useEffect } from "react";
import { keepNeutronMarks, type NeutronMark } from "../galaxy3d/neutronMarks";
import { readFlownRoute } from "../neutronDrawer/neutronKept";
import { onServerChange } from "../serverChanges";
import type { Setter } from "./mapTypes";

export function useFlownRoute({
  inFront,
  setNeutronHops,
}: {
  inFront: boolean;
  setNeutronHops: Setter<NeutronMark[]>;
}): void {
  useEffect(() => {
    if (!inFront) return;
    const read = () =>
      void readFlownRoute().then((r) => {
        if (!r?.line) return;
        keepNeutronMarks(r.line);
        setNeutronHops(r.line);
      });
    read();
    return onServerChange("neutron-live", read);
  }, [inFront, setNeutronHops]);
}
