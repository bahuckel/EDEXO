/** Whether EDSM and Spansh have a system (server/systemLogged.ts). */

export interface LoggedAnswer {
  /**
   * "asking": on its way. "none": it has no such system. "known": somebody has been there. "name": it has the name
   * alone, which somebody's plotted route is enough for. "failed": it gave no answer and is asked again. "off": not asked
   * (Options).
   */
  state: "asking" | "none" | "known" | "name" | "failed" | "off";
  /** EDSM: somebody jumped there, but no body of it is logged. */
  unscanned?: true;
  /** EDSM: who logged it first there, and the day (YYYY-MM-DD). */
  by?: string;
  on?: string;
}

export interface SystemLogged {
  edsm: LoggedAnswer;
  spansh: LoggedAnswer;
}
