/** Which d3d11 mod a file in the game folder is: EDEXO's DLL, or EDHM's 3DMigoto, in its place or set aside. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** A string every build of edexo_hud.dll carries (its log lines name it), so a d3d11.dll can be told as ours. */
const OURS_MARK = Buffer.from("edexo_hud.dll", "latin1");

export function isOurs(file: string): boolean {
  try {
    return readFileSync(file).includes(OURS_MARK);
  } catch {
    return false;
  }
}

/** 3DMigoto (EDHM), or the 2DMigoto ED-UP offers in its place. */
export function isEdhm(file: string): boolean {
  if (path.basename(file).toLowerCase() === "d3d11_edhm.dll") return true;
  try {
    return /[23]dmigoto/i.test(readFileSync(file, "latin1").replaceAll("\0", "")); // its version text is UTF-16
  } catch {
    return false;
  }
}

/** EDHM's d3d11.dll under a name the game does not load, while EDEXO colours the HUD in its place (edhmSwitch.ts). */
export const EDHM_ASIDE = "d3d11.dll.edhm-set-aside";

/** Whether the EDHM in this game folder is set aside: nothing but EDEXO's own DLL, or none, has taken its place. */
export function edhmIsAside(dir: string): boolean {
  const front = path.join(dir, "d3d11.dll");
  return existsSync(path.join(dir, EDHM_ASIDE)) && existsSync(path.join(dir, "d3dx.ini")) && (!existsSync(front) || isOurs(front));
}
