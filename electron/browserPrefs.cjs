// @ts-check
"use strict";

/*
  The EDEXO browser's settings (plan 9, owner 2026-10-13), in `edexo-browser.json` beside the app's own: per site
  (registrable domain) whether its cookies and storage are kept ("Remember this site"; incognito otherwise) and
  whether blocking is off for it; the start page's own links; the search engine; "Keep page cache" and "Remember
  passwords" (owner, 2026-10-16, both off by default) with the origins never to offer a save for (no secrets here:
  the passwords themselves are in browserPasswords.cjs). Kept in the app's settings, not in the browser's storage,
  so "Clear everything" cannot lose them and a site cannot read them.
*/

const fs = require("node:fs");
const path = require("node:path");
const { writeFileAtomic } = require("./atomicWrite.cjs");
const { passwordOrigin } = require("./browserPasswords.cjs");

/** @type {Record<string, { label: string; url: string }>} */
const SEARCH_ENGINES = {
  duckduckgo: { label: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  startpage: { label: "Startpage", url: "https://www.startpage.com/do/search?q=%s" },
  brave: { label: "Brave Search", url: "https://search.brave.com/search?q=%s" },
  google: { label: "Google", url: "https://www.google.com/search?q=%s" },
  bing: { label: "Bing", url: "https://www.bing.com/search?q=%s" },
};

/** The start page's cards (owner, 2026-10-13); his own come after them. */
const DEFAULT_LINKS = [
  { name: "EDEXO", url: "https://bahuckel.com/projects/edexo-compare" },
  { name: "EDSM", url: "https://www.edsm.net" },
  { name: "EDAstro", url: "https://edastro.com" },
  { name: "Spansh", url: "https://spansh.co.uk" },
  { name: "ED GGG", url: "https://ed-ggg.github.io/edggg/" },
  { name: "ED-DSN", url: "https://ed-dsn.net" },
  { name: "Inara", url: "https://inara.cz" },
];

const MAX_LINKS = 40;
const MAX_SITES = 2000;
const MAX_NEVER = 2000;

/**
 * An exact https origin ("https://host[:port]"), or null.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
function httpsOrigin(raw) {
  const origin = passwordOrigin(raw);
  return origin === raw ? origin : null;
}

/**
 * An http(s) URL, or null.
 *
 * @param {unknown} raw
 * @returns {URL | null}
 */
function httpUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

/**
 * @typedef {{ remember: boolean; blocking: boolean; origins: string[] }} SitePrefs
 * @typedef {{ name: string; url: string }} Link
 * @typedef {{
 *   sites: Record<string, SitePrefs>;
 *   links: Link[];
 *   engine: string;
 *   customSearch: string | null;
 *   keepCache: boolean;
 *   rememberPasswords: boolean;
 *   passwordNever: string[];
 * }} BrowserPrefsData
 */

/**
 * @param {{ dir: string }} o
 */
function createBrowserPrefs(o) {
  const file = path.join(o.dir, "edexo-browser.json");
  /** @type {BrowserPrefsData} */
  let data = {
    sites: {},
    links: [],
    engine: "duckduckgo",
    customSearch: null,
    keepCache: false,
    rememberPasswords: false,
    passwordNever: [],
  };
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && typeof raw === "object") {
      if (raw.sites && typeof raw.sites === "object") {
        for (const [d, s] of Object.entries(raw.sites).slice(0, MAX_SITES)) {
          if (!/^[a-z0-9.-]{1,253}$/.test(d) || !s || typeof s !== "object") continue;
          data.sites[d] = {
            remember: s.remember === true,
            blocking: s.blocking !== false,
            origins: Array.isArray(s.origins)
              ? s.origins.filter((/** @type {unknown} */ x) => typeof x === "string" && httpUrl(x)).slice(0, 50)
              : [],
          };
        }
      }
      if (Array.isArray(raw.links))
        data.links = raw.links
          .filter((/** @type {any} */ l) => l && typeof l.name === "string" && httpUrl(l.url))
          .slice(0, MAX_LINKS)
          .map((/** @type {Link} */ l) => ({ name: l.name.slice(0, 60), url: /** @type {URL} */ (httpUrl(l.url)).href }));
      if (typeof raw.engine === "string" && (raw.engine in SEARCH_ENGINES || raw.engine === "custom"))
        data.engine = raw.engine;
      if (
        typeof raw.customSearch === "string" &&
        raw.customSearch.includes("%s") &&
        httpUrl(raw.customSearch.replace("%s", "x"))
      )
        data.customSearch = raw.customSearch;
      data.keepCache = raw.keepCache === true;
      data.rememberPasswords = raw.rememberPasswords === true;
      if (Array.isArray(raw.passwordNever))
        data.passwordNever = [...new Set(raw.passwordNever.filter((/** @type {unknown} */ x) => httpsOrigin(x)))].slice(
          0,
          MAX_NEVER,
        );
    }
  } catch {
    /* first start, or a broken file: the defaults */
  }

  const save = () => {
    try {
      fs.mkdirSync(o.dir, { recursive: true });
      writeFileAtomic(file, `${JSON.stringify({ formatVersion: 1, ...data }, null, 1)}\n`);
    } catch (e) {
      console.warn("[edexo-compare] browser settings not saved:", e);
    }
  };

  /** @param {string} domain @returns {SitePrefs} */
  const site = (domain) => data.sites[domain] ?? { remember: false, blocking: true, origins: [] };
  /** @param {string} domain @param {Partial<SitePrefs>} patch */
  const setSite = (domain, patch) => {
    if (!/^[a-z0-9.-]{1,253}$/.test(domain)) return;
    const next = { ...site(domain), ...patch };
    // A site with nothing to remember about it is not kept.
    if (!next.remember && next.blocking) delete data.sites[domain];
    else data.sites[domain] = next;
    save();
  };

  return {
    site,
    /** Remember this site (keep its cookies and storage), or not. */
    setRemember: (/** @type {string} */ domain, /** @type {unknown} */ on) =>
      setSite(domain, { remember: on === true, origins: on ? site(domain).origins : [] }),
    setBlocking: (/** @type {string} */ domain, /** @type {unknown} */ on) => setSite(domain, { blocking: on !== false }),
    /**
     * An origin of a remembered site seen in a tab: its storage is kept with the site's.
     *
     * @param {string} domain
     * @param {string} origin
     */
    noteOrigin(domain, origin) {
      const s = data.sites[domain];
      if (!s || !s.remember || s.origins.includes(origin) || s.origins.length >= 50) return;
      s.origins.push(origin);
      save();
    },
    /** @param {string} domain */
    forget(domain) {
      delete data.sites[domain];
      save();
    },
    /** Every origin whose storage is kept. */
    keptOrigins() {
      /** @type {string[]} */
      const out = [];
      for (const [d, s] of Object.entries(data.sites)) if (s.remember) out.push(...originsOf(d, s.origins));
      return [...new Set(out)];
    },
    rememberedDomains: () => Object.keys(data.sites).filter((d) => data.sites[d].remember),
    links: () => [
      ...DEFAULT_LINKS.map((l) => ({ ...l, builtIn: true })),
      ...data.links.map((l) => ({ ...l, builtIn: false })),
    ],
    /** @param {unknown} name @param {unknown} url */
    addLink(name, url) {
      const u = httpUrl(url);
      const n = typeof name === "string" ? name.trim().slice(0, 60) : "";
      if (!u || !n || data.links.length >= MAX_LINKS) return false;
      // One link per address (1.2.19 review): links are keyed and removed by address, so a second copy of a link, or
      // of a built-in one, could not be told apart and removing one removed both.
      if (DEFAULT_LINKS.some((l) => new URL(l.url).href === u.href) || data.links.some((l) => l.url === u.href)) return false;
      data.links.push({ name: n, url: u.href });
      save();
      return true;
    },
    /** @param {unknown} url */
    removeLink(url) {
      const before = data.links.length;
      data.links = data.links.filter((l) => l.url !== url);
      if (data.links.length !== before) save();
      return data.links.length !== before;
    },
    engines: () => Object.entries(SEARCH_ENGINES).map(([key, e]) => ({ key, label: e.label })),
    engine: () => data.engine,
    customSearch: () => data.customSearch,
    /** @param {string} key @param {unknown} [custom] */
    setEngine(key, custom) {
      if (key === "custom") {
        if (typeof custom !== "string" || !custom.includes("%s") || !httpUrl(custom.replace("%s", "x")))
          return false;
        data.customSearch = custom.slice(0, 500);
      } else if (!(key in SEARCH_ENGINES)) return false;
      data.engine = key;
      save();
      return true;
    },
    /** Keep the HTTP cache when the rest of what sites stored is cleared (pages load faster on a revisit). */
    keepCache: () => data.keepCache,
    /** @param {unknown} on */
    setKeepCache(on) {
      data.keepCache = on === true;
      save();
    },
    /** Offer to save logins, and fill saved ones from the key button. Off leaves the saved ones in place. */
    rememberPasswords: () => data.rememberPasswords,
    /** @param {unknown} on */
    setRememberPasswords(on) {
      data.rememberPasswords = on === true;
      save();
    },
    /** Origins never to offer a password save for ("Never for this site"). */
    passwordNever: () => [...data.passwordNever],
    /** @param {unknown} origin */
    addPasswordNever(origin) {
      const ok = httpsOrigin(origin);
      if (
        !ok ||
        data.passwordNever.includes(ok) ||
        data.passwordNever.length >= MAX_NEVER
      )
        return false;
      data.passwordNever.push(ok);
      save();
      return true;
    },
    /** @param {unknown} origin */
    removePasswordNever(origin) {
      const before = data.passwordNever.length;
      data.passwordNever = data.passwordNever.filter((x) => x !== origin);
      if (data.passwordNever.length !== before) save();
      return data.passwordNever.length !== before;
    },
    /**
     * The search URL for typed text.
     *
     * @param {string} text
     */
    searchUrl(text) {
      const tpl =
        data.engine === "custom" && data.customSearch
          ? data.customSearch
          : (SEARCH_ENGINES[data.engine] ?? SEARCH_ENGINES.duckduckgo).url;
      return tpl.replace("%s", encodeURIComponent(text));
    },
  };
}

/**
 * A site's origins for a storage clear: its own and its www. name, and the ones noted while it was remembered. No
 * "www." before an address (192.168.1.20): an origin Chromium rejects fails the whole clear (review 1.2.16; the two
 * clears in browserTabs.cjs still sent one, review 2026-11-10 D7).
 *
 * @param {string} domain
 * @param {readonly string[]} [noted]
 * @returns {string[]}
 */
function originsOf(domain, noted = []) {
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(domain) || domain.includes(":");
  const out = [`https://${domain}`, ...(ip ? [] : [`https://www.${domain}`]), ...noted];
  return [...new Set(out)].filter((o) => httpUrl(o) != null);
}

module.exports = { createBrowserPrefs, httpUrl, originsOf, DEFAULT_LINKS, SEARCH_ENGINES };
