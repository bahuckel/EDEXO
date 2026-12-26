/** What EDSM and Spansh say of a system, in words (server/systemLogged.ts). */
import type { LoggedAnswer, SystemLogged } from "./dto/systemLogged.js";

/** By one of the two somebody has been there: no first discovery. */
export const someoneLogged = (l: SystemLogged | undefined): boolean => l?.edsm.state === "known" || l?.spansh.state === "known";

/** An answer is still on its way. */
export const loggedPending = (l: SystemLogged | undefined): boolean => l?.edsm.state === "asking" || l?.spansh.state === "asking";

/** "already logged: EDSM (Jameson, 2020-07-23), not on Spansh" */
export function loggedWords(l: SystemLogged): string {
  const services: [string, LoggedAnswer][] = [
    ["EDSM", l.edsm],
    ["Spansh", l.spansh],
  ];
  const having = (state: LoggedAnswer["state"]) => services.filter(([, a]) => a.state === state);
  const names = (state: LoggedAnswer["state"], word: string) => having(state).map(([name]) => name).join(` ${word} `);
  const who = having("known").map(([name, a]) => {
    const detail = [a.by, a.on, a.unscanned && "nothing scanned"].filter(Boolean).join(", ");
    return detail ? `${name} (${detail})` : name;
  });
  return [
    who.length ? `already logged: ${who.join(" and ")}` : "",
    having("none").length ? `not on ${names("none", "or")}` : "",
    having("name").length ? `only the name on ${names("name", "and")}` : "",
    having("asking").length ? `asking ${names("asking", "and")}…` : "",
    having("failed").length ? `no answer from ${names("failed", "or")} yet` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
