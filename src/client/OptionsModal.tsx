/**
 * Options: a list of pages on the left (options/sections.ts names them), the chosen page on the right (OptionsPanels.tsx).
 */
import { useEffect, useRef, useState } from "react";
import type { AppSnapshot } from "@shared/types";
import { withTransition } from "./motion";
import { ModalHead } from "./ui/ModalHead";
import { tabListKeyDown } from "./ui/Tabs";
import { useModal } from "./ui/useModal";
import { OptionsPage } from "./OptionsPanels";
import { lastSection, optionsSections, rememberSection, type OptionsApp, type OptionsSection } from "./options/sections";

export function MapOptionsModal({
  snap,
  plusMinCr,
  plusPlusMinCr,
  onClose,
  app = "compare",
}: {
  snap: AppSnapshot;
  plusMinCr: number;
  plusPlusMinCr: number;
  onClose: () => void;
  /** Colonize and Trader keep what is the same app-wide and leave out Compare's own: exobiology, the snapshot stamp and
   *  the developer tools. */
  app?: OptionsApp;
}) {
  const compare = app === "compare";
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const [section, setSection] = useState<OptionsSection>(() => lastSection(app));
  const pageRef = useRef<HTMLDivElement>(null);
  const sections = optionsSections(app);
  const go = (key: OptionsSection) => {
    setSection(key);
    rememberSection(key);
  };
  useEffect(() => {
    pageRef.current?.scrollTo({ top: 0 });
  }, [section]);

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-panel options-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="options-modal-title"
        onClick={(ev) => ev.stopPropagation()}
      >
        <ModalHead title="Options" titleId="options-modal-title" onClose={onClose} />
        <div className="opt-body">
          <div className="opt-nav" role="tablist" aria-label="Options" aria-orientation="vertical" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
            {sections.map((s) => (
              <button
                key={s.key}
                type="button"
                role="tab"
                id={`opt-tab-${s.key}`}
                data-options-tab={s.key}
                aria-selected={section === s.key}
                aria-controls="opt-page"
                tabIndex={section === s.key ? 0 : -1}
                className={`opt-nav__item${section === s.key ? " opt-nav__item--on" : ""}`}
                onClick={() => go(s.key)}
              >
                <span className="opt-nav__label">{s.label}</span>
                <span className="opt-nav__holds">{s.holds}</span>
              </button>
            ))}
          </div>
          <div ref={pageRef} id="opt-page" className="opt-page" role="tabpanel" aria-labelledby={`opt-tab-${section}`} key={section}>
            <OptionsPage section={section} snap={snap} compare={compare} plusMinCr={plusMinCr} plusPlusMinCr={plusPlusMinCr} />
          </div>
        </div>
      </div>
    </div>
  );
}
