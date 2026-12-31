/**
 * In the Neutron route drawer's explanation: how many jumps EDEXO's plans take beside those of Spansh's Galaxy Plotter.
 * Both planned the same trips with the same two ships: 98 to systems picked at random all over the galaxy (about twenty
 * of each length, half with either ship; two in five start at Sol, Colonia or Sagittarius A*, the others at random
 * too), and the three everybody knows with the ×4 ship. The numbers are of the planner's search as it is
 * (server/neutronRouteSearch.ts): a change to it means measuring them again.
 */

/** Jumps for a trip, EDEXO's and Spansh's; for the lengths the average, rounded. */
export const COMPARED: readonly { trip: string; edexo: number; spansh: number }[] = [
  { trip: "1,000 ly", edexo: 7, spansh: 7 },
  { trip: "5,000 ly", edexo: 25, spansh: 26 },
  { trip: "10,000 ly", edexo: 42, spansh: 43 },
  { trip: "20,000 ly", edexo: 78, spansh: 79 },
  { trip: "50,000 ly", edexo: 184, spansh: 186 },
  { trip: "Sol to Colonia", edexo: 96, spansh: 92 },
  { trip: "Sol to Sagittarius A*", edexo: 111, spansh: 114 },
  { trip: "Sol to Beagle Point", edexo: 329, spansh: 323 },
];

const LINE = "tw:[border-bottom:1px_solid_var(--accent-a15)]";
const NAME = "tw:p-[2px_0] tw:text-left tw:font-[400]";
const CELL = "tw:p-[2px_0_2px_12px] tw:text-right";

export function NeutronCompared() {
  return (
    <>
      <p>
        <b>Compared with Spansh.</b> How many jumps a trip takes with EDEXO&apos;s plan and with Spansh&apos;s Galaxy
        Plotter. For each length it is the average of about 20 random trips all over the galaxy, half with a ×4 ship
        (68.5 ly), half with a ×6 one (73.5 ly). The trips from Sol are with the ×4 ship.
      </p>
      <table className="tw:m-[0_0_var(--s-6)] tw:w-full tw:border-collapse tw:tabular-nums" aria-label="Jumps with EDEXO and with Spansh">
        <thead>
          <tr className={`${LINE} tw:text-muted`}>
            <th scope="col" className={NAME}>
              Trip
            </th>
            <th scope="col" className={`${CELL} tw:font-[400]`}>
              EDEXO
            </th>
            <th scope="col" className={`${CELL} tw:font-[400]`}>
              Spansh
            </th>
          </tr>
        </thead>
        <tbody>
          {COMPARED.map((c) => (
            <tr key={c.trip} className={LINE}>
              <th scope="row" className={NAME}>
                {c.trip}
              </th>
              <td className={CELL}>{c.edexo}</td>
              <td className={CELL}>{c.spansh}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        About level, then. All of these are plans from December 2026, not flights. EDEXO keeps 2 % of every supercharge&apos;s
        reach in hand, in case your ship is heavier than planned. Where hardly any system is logged, its normal jumps are
        an estimate: over logged systems alone, its trips take 0.7 % more jumps than Spansh&apos;s.
      </p>
    </>
  );
}
