/**
 * Options › Developer: the tools the app's own data is made with, each off until it is switched on. Photo mode and the
 * research trackers exist in the owner's build only.
 */
import type { AppSnapshot } from "@shared/types";
import { ExoMissLogPanel } from "../ExoMissLogPanel";
import { useToast } from "../ui/feedback";
import { FeederCorpusSetting } from "./FeederCorpusSetting";
import { OptionGroup, OptionSwitch } from "./OptionParts";
import { OwnerToolsPanel } from "./OwnerToolsPanel";
import { sendOrToast } from "./postSetting";

export function DeveloperPanel({ snap }: { snap: AppSnapshot }) {
  const toast = useToast();
  const feeder = snap.feederEnabled === true;
  return (
    <>
      <OptionGroup
        title="Tools"
        help={
          <p>
            <strong>Data feeder</strong>: the tool the species profiles are built with, from a corpus of sample packs that
            does not ship with the app. It adds the menu&apos;s Data feeder entry (where this PC has a corpus) and the
            launcher&apos;s Spansh dump import. The profiles you predict with are built in already; most commanders never
            need this.
          </p>
        }
      >
        <OptionSwitch
          label="Data feeder"
          note="builds the species profiles from sample packs; not needed to play"
          checked={feeder}
          onChange={(value) => void sendOrToast("/api/settings/feeder", { value }, toast)}
        />
        {feeder ? <FeederCorpusSetting /> : null}
        {snap.ownerTools ? (
          <OptionSwitch
            label="Photo mode"
            note="marks the plants that still need a photo, and adds Plants to photograph to the menu"
            checked={snap.photoMode === true}
            testId="photo-mode"
            onChange={(value) => void sendOrToast("/api/owner/photo-mode", { value }, toast)}
          />
        ) : null}
        <ExoMissLogPanel outliers={snap.exoOutliers} />
      </OptionGroup>
      {snap.ownerTools ? <OwnerToolsPanel /> : null}
    </>
  );
}
