/**
 * Open a row of the Boxels table (Boxel.tsx): the system in EDEXO's own view, from the journals or from Spansh.
 */
import type { BoxelTableRowDTO } from "@shared/boxel";
import { showPickedSystem } from "../tabs/tabStore";
import type { useToast } from "../ui/feedback";
import { json } from "./boxelLabels";

/*
  Open (owner, 2026-10-05): a system you flew opens in EDEXO from your journals; one you did not is
  looked up on Spansh (keyless and unthrottled, where EDSM allows about 360 requests an hour) and
  shown the same way — by the id64 a Look up kept, else by a name search.
*/
export function openBoxelRow(r: BoxelTableRowDTO, onClose: () => void, toast: ReturnType<typeof useToast>): void {
  const view = async (systemAddress: number, starSystem: string) => {
    await fetch("/api/ui/view-system", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ systemAddress, starSystem }),
    });
    showPickedSystem(onClose);
  };
  const open = async (system: string) => {
    try {
      const r = await fetch(`/api/system/spansh-search?q=${encodeURIComponent(system)}`);
      const j = (await r.json()) as { systems?: { systemAddress: number; starSystem: string }[] };
      const hit = (j.systems ?? []).find((s) => s.starSystem.toLowerCase() === system.toLowerCase());
      if (!hit) {
        toast.error(`${system}: nobody has logged it on Spansh yet — it may be undiscovered.`);
        return;
      }
      await view(hit.systemAddress, hit.starSystem);
    } catch {
      toast.error("Spansh could not be reached.");
    }
  };
  if (r.systemAddress != null)
    void view(r.systemAddress, r.name).catch(() => toast.error("The app's server could not be reached."));
  else void open(r.name);
}
