import { createContext, useContext } from "react";
import { footfallPrice, footfallPriceTitle, type FootfallCertainty, type FootfallPrice } from "@shared/footfallValue";

/**
 * The body's first-footfall answer, for every species card under it (WEBUI-REDESIGN 1.1 / 1.2).
 *
 * `walked` → the card's value is the list price. `unwalked` → the card's value is ×5, because that
 * is what the plant pays here, unless he took the ×5 tick out of the filter window (`x5`).
 * `unknown` → list price with the ×5 one hover away. Provided by the
 * body pane so the genus groups and cards do not have to thread it through three levels of props.
 */
export const FootfallContext = createContext<{ certainty: FootfallCertainty; x5: boolean }>({ certainty: "unknown", x5: true });

/** How a price is shown on this body, with the hover text for one of `listCredits`. */
export function useFootfallPrice(listCredits: number | null | undefined): FootfallPrice & { title: string } {
  const { certainty, x5 } = useContext(FootfallContext);
  return { ...footfallPrice(certainty, x5), title: listCredits == null ? "" : footfallPriceTitle(listCredits, certainty, x5) };
}
