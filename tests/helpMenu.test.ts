/**
 * Menu › Help (plan-1.4.8 item 19, owner 2026-12-17): the tour and contact links, in the dropdown as menu entries and
 * on the wide bar behind a Help button.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HELP_LINKS, HelpMenu } from "../src/client/header/HelpMenu.js";

describe("Help", () => {
  it("links the tour and the contact page", () => {
    expect(HELP_LINKS.map((l) => [l.label, l.href])).toEqual([
      ["Tour", "https://bahuckel.com/projects/edexo/tour"],
      ["Contact me", "https://bahuckel.com/contact"],
    ]);
  });

  it("in the dropdown: both links as menu entries that open a new window", () => {
    const html = renderToStaticMarkup(createElement(HelpMenu, { asMenu: true }));
    expect(html).toContain(">Help<");
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
    expect(html).toContain('href="https://bahuckel.com/projects/edexo/tour" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="https://bahuckel.com/contact"');
  });

  it("on the wide bar: a closed Help button with a menu", () => {
    const html = renderToStaticMarkup(createElement(HelpMenu, { asMenu: false }));
    expect(html).toContain('aria-label="Help"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("bahuckel.com/contact");
  });
});
