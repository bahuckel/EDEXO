/**
 * Help (plan-1.4.8 item 19, owner 2026-12-17: "menu - Help - Two options in it, a link to the Tour on the website
 * (https://bahuckel.com/projects/edexo/tour) and Contact me, that takes you to (https://bahuckel.com/contact)").
 *
 * On the wide app bar: a Help button with its own two-entry menu (the menu-button keys of ui/Menu.tsx). In the
 * dropdown below 1,700 px, where the bar is itself a menu: the two links as its last entries, under a "Help" label.
 * Links open as the footer's do (a new window: the system browser, or the EDEXO browser where that is on).
 */
import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Tooltip } from "../ui/Tooltip";
import { MENU_ITEM, useMenuButton } from "../ui/Menu";

export const HELP_LINKS = [
  { label: "Tour", hint: "A walk through EDEXO on the website", href: "https://bahuckel.com/projects/edexo/tour" },
  { label: "Contact me", hint: "Questions, ideas or a bug: write to me", href: "https://bahuckel.com/contact" },
] as const;

function HelpLink({ link, onPick }: { link: (typeof HELP_LINKS)[number]; onPick?: () => void }) {
  return (
    <a {...MENU_ITEM} className="help-menu__item" href={link.href} target="_blank" rel="noopener noreferrer" onClick={onPick}>
      <strong>{link.label}</strong>
      <span className="dim">{link.hint}</span>
    </a>
  );
}

export function HelpMenu({ asMenu }: { asMenu: boolean }) {
  const [open, setOpen] = useState(false);
  const menu = useMenuButton<HTMLButtonElement, HTMLDivElement>(open, setOpen);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (ref.current && !ref.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  if (asMenu)
    return (
      <>
        <span className="help-menu__label" aria-hidden="true">
          Help
        </span>
        {HELP_LINKS.map((l) => (
          <HelpLink key={l.href} link={l} />
        ))}
      </>
    );

  return (
    <div className="help-menu" ref={ref}>
      <Tooltip text="Help — the tour of EDEXO on the website, and how to contact me.">
        <button
          type="button"
          className={`appbar-icon-btn${open ? " appbar-icon-btn--open" : ""}`}
          aria-label="Help"
          {...menu.buttonProps}
          onClick={menu.toggle}
        >
          <CircleHelp size={18} aria-hidden="true" />
        </button>
      </Tooltip>
      {open ? (
        <div className="help-menu__list" {...menu.menuProps}>
          {HELP_LINKS.map((l) => (
            <HelpLink key={l.href} link={l} onPick={() => setOpen(false)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
