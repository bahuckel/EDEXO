/**
 * The pages of Options, what stands on each and in which order. Every page is built from the same rows
 * (options/OptionParts.tsx); simple choices stand in the open, and only what few need is folded.
 */
import type { AppSnapshot } from "@shared/types";
import { CollectionFocusPanel } from "./options/CollectionFocusPanel";
import { BackdropSetting, ColourSchemePanel, TabViewSetting } from "./options/ColourSchemePanel";
import { DataDownloadsButton } from "./options/DataDownloadsPanel";
import { DeveloperPanel } from "./options/DeveloperPanel";
import { ExoAlertsSetting } from "./options/ExoAlertsSetting";
import { FontSetting } from "./options/FontSetting";
import { HeaderPictureSetting } from "./options/HeaderPictureSetting";
import { InterfaceStyleSetting } from "./options/InterfaceStyleSetting";
import { JournalsPanel } from "./options/JournalsPanel";
import { MapMarksSetting } from "./options/MapMarksSetting";
import { MotionSetting } from "./options/MotionSetting";
import { NextBoxelSetting } from "./options/NextBoxelSetting";
import { NotifyPanel } from "./options/NotifyPanel";
import { OnlineServices } from "./options/OnlineServices";
import { OptionGroup } from "./options/OptionParts";
import { PhonePanel } from "./options/PhonePanel";
import { SnapshotStampPanel } from "./options/SnapshotStampPanel";
import { StarPredictionsPanel } from "./options/StarPredictionsPanel";
import type { OptionsSection } from "./options/sections";

function LookPage({ snap, compare }: { snap: AppSnapshot; compare: boolean }) {
  return (
    <>
      <OptionGroup
        title="Colours and style"
        help={
          <p>
            Colours that mean something keep theirs whatever you pick: green for the live sampling run, blue for done, red and
            yellow for warnings, the rarity colours, the planet types and the ×5 badge.
            The HUD overlays have their own colours, in the launcher&apos;s Overlay. The look is kept on this device.
          </p>
        }
      >
        <ColourSchemePanel />
        <InterfaceStyleSetting />
        <FontSetting />
      </OptionGroup>
      <OptionGroup
        title="Header and background"
        help={
          <p>
            The header picture is the view over the ground of the body on show: its skyline is the system&apos;s own, its
            land follows the kind of body, and the plants on it are the ones the app expects or has found there, so a body
            without biology is bare ground.
          </p>
        }
      >
        <HeaderPictureSetting />
        <NextBoxelSetting />
        <BackdropSetting />
      </OptionGroup>
      <OptionGroup title="Movement and screens">
        <MotionSetting />
        <TabViewSetting />
        {compare ? <SnapshotStampPanel prefs={snap.photoStamp} /> : null}
      </OptionGroup>
    </>
  );
}

export function OptionsPage({
  section,
  snap,
  compare,
  plusMinCr,
  plusPlusMinCr,
}: {
  section: OptionsSection;
  snap: AppSnapshot;
  compare: boolean;
  plusMinCr: number;
  plusPlusMinCr: number;
}) {
  switch (section) {
    case "look":
      return <LookPage snap={snap} compare={compare} />;
    case "notices":
      return <NotifyPanel />;
    case "exobiology":
      return (
        <>
          <MapMarksSetting plusMinCr={plusMinCr} plusPlusMinCr={plusPlusMinCr} />
          <StarPredictionsPanel mode={snap.starPredictions} />
          <CollectionFocusPanel />
          <ExoAlertsSetting />
        </>
      );
    case "online":
      return (
        <>
          <OnlineServices snap={snap} />
          <OptionGroup title="Downloads">
            <DataDownloadsButton />
          </OptionGroup>
        </>
      );
    case "phone":
      return <PhonePanel snap={snap} />;
    case "journals":
      return <JournalsPanel snap={snap} compare={compare} />;
    case "developer":
      return <DeveloperPanel snap={snap} />;
  }
}
