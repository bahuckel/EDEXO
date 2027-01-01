/**
 * In the Neutron route drawer's explanation: how many jumps EDEXO's plans take beside those of Spansh's Galaxy Plotter.
 * Both planned the same trips with the same two ships: 42 between systems picked at random all over the galaxy, none of
 * which the search was tuned on (half with either ship; some start at Sol, Colonia or Sagittarius A*), and the three
 * everybody knows with the ×4 ship. The numbers are of the planner's search as it is (server/neutronRouteSearch.ts): a
 * change to it means measuring them again.
 */

/** Jumps for a trip, EDEXO's and Spansh's; for the lengths the average, rounded. */
export const COMPARED: readonly { trip: string; edexo: number; spansh: number }[] = [
  { trip: "5,000 ly", edexo: 22, spansh: 23 },
  { trip: "10,000 ly", edexo: 42, spansh: 43 },
  { trip: "20,000 ly", edexo: 79, spansh: 80 },
  { trip: "50,000 ly", edexo: 175, spansh: 178 },
  { trip: "Sol to Colonia", edexo: 92, spansh: 92 },
  { trip: "Sol to Sagittarius A*", edexo: 110, spansh: 114 },
  { trip: "Sol to Beagle Point", edexo: 324, spansh: 323 },
];

const LINE = "tw:[border-bottom:1px_solid_var(--accent-a15)]";
const NAME = "tw:p-[2px_0] tw:text-left tw:font-[400]";
const CELL = "tw:p-[2px_0_2px_12px] tw:text-right";

export function NeutronCompared() {
  return (
    <>
      <p>
        <b>Compared with Spansh.</b> How many jumps a trip takes with EDEXO&apos;s plan and with Spansh&apos;s Galaxy
        Plotter. For each length it is the average of 7 to 14 random trips all over the galaxy, half with a ×4 ship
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
        About 2 % fewer over all 42 random trips: fewer jumps on 27 of them, as many on 9, more on 6. These are plans from
        January 2027, not flights. EDEXO goes nearly to the end of your ship&apos;s reach, by what it weighs at each jump, and
        plans again on the way when a jump would no longer fit. Where hardly any system is logged, its normal jumps are an
        estimate: over logged systems alone it is level with Spansh.
      </p>
    </>
  );
}
