// @ts-check
"use strict";

/*
  The EDEXO browser's address helpers (browserTabs.cjs, which re-exports them): what the address bar's text opens,
  the hosts HTTPS-first leaves alone, Inara's commodity search, and the plain Chrome user agent. No Electron, no
  state (audit 2026-10-22).
*/

const { httpUrl } = require("./browserPrefs.cjs");

/**
 * Hosts plain HTTP is never upgraded for: this machine and the home network. The private ranges as addresses only
 * (review 2026-11-10 D7: "10.example.com" and "192.168.evil.com" are public names, and were sent plain).
 * @param {string} host
 * @returns {boolean}
 */
function isLocalHost(host) {
  const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    (ipv4 && (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host))) ||
    host === "[::1]"
  );
}

/**
 * What the address bar's text means: an http(s) URL, a host name ("edsm.net", "localhost:7111"), or a search.
 * Anything with another scheme (file:, javascript:, chrome: …) is searched for, never opened.
 * @param {unknown} text
 * @param {(query: string) => string} searchUrl
 * @returns {string | null}
 */
function resolveTyped(text, searchUrl) {
  const t = String(text ?? "")
    .trim()
    .slice(0, 2048);
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return httpUrl(t)?.href ?? searchUrl(t);
  if (!/\s/.test(t) && /^[^/:]+(:\d{1,5})?(\/.*)?$/.test(t)) {
    const host = t.split(/[/:]/)[0].toLowerCase();
    if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return `http://${t}`;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(host))
      return httpUrl(`https://${t}`)?.href ?? searchUrl(t);
  }
  return searchUrl(t);
}

/**
 * The path of a page about the game on Inara, null for any other address. https only, inara.cz or www.inara.cz.
 * @param {unknown} url
 * @returns {string | null}
 */
function inaraPath(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && /^(www\.)?inara\.cz$/i.test(u.hostname) && /^\/elite\//i.test(u.pathname) ? u.pathname : null;
  } catch {
    return null;
  }
}

/**
 * What EDEXO's own links to Inara may open in the browser: a station's page, the commodity search.
 * @param {unknown} url
 * @returns {boolean}
 */
const isInaraPage = (url) => inaraPath(url) != null;

/**
 * Inara's commodity search: the only pages the EDEXO pop-up reads.
 * @param {unknown} url
 * @returns {boolean}
 */
const isInaraCommodityPage = (url) => /^\/elite\/commodities\/?$/i.test(inaraPath(url) ?? "");

function chromeUserAgent() {
  const os =
    process.platform === "win32"
      ? "Windows NT 10.0; Win64; x64"
      : process.platform === "darwin"
        ? "Macintosh; Intel Mac OS X 10_15_7"
        : "X11; Linux x86_64";
  // Chrome freezes the minor parts of its version in the user agent.
  const major = String(process.versions.chrome || "130").split(".")[0];
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

module.exports = { isLocalHost, resolveTyped, isInaraPage, isInaraCommodityPage, chromeUserAgent };
