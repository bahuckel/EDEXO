/**
 * How each engineer is found, invited and unlocked, in our own words (Nimblor via the owner, 2026-12-19; owner: no
 * links, keep it local). The game's own facts (in game: the Engineers panel), 2026-12-20, checked against the data's
 * unlock items (engineering.json `engineerUnlocks`, which keeps the items with their counts; this file adds the steps no
 * item covers).
 *
 * The order is the order the game reveals them: an engineer, then the ones they tell you of, depth first.
 */

export interface EngineerAccess {
  /** Who tells you of them (at rank 3-4 with them); empty: known from the start. */
  from: string[];
  /** What earns the invitation (ship engineers). */
  invite?: string;
  /** The unlock in words, where the data's items do not cover it (credits, bonds, deeds). */
  unlock?: string;
  /** What they take for a referral to the engineer they name (on foot). */
  referral?: string;
  /** The system needs a permit. */
  permit?: boolean;
}

export const ENGINEER_ACCESS: Readonly<Record<string, EngineerAccess>> = {
  // Ship engineers, the Bubble and Colonia.
  "Felicity Farseer": { from: [], invite: "Explorer rank Scout or above." },
  "Juri Ishmaak": {
    from: ["Felicity Farseer"],
    invite: "More than 50 federal combat bonds claimed.",
    unlock: "Hand in federal combat bonds worth 100,000 cr (some commanders were asked for 1,000,000 cr; why is not known).",
  },
  "Colonel Bris Dekker": {
    from: ["Juri Ishmaak"],
    invite: "Friendly with the Federation.",
    unlock: "Hand in federal combat bonds worth 1,000,000 cr (10,000,000 cr for some; why is not known).",
    permit: true,
  },
  "The Sarge": { from: ["Juri Ishmaak"], invite: "Federal Navy rank Midshipman or above." },
  "Elvira Martuuk": { from: [], invite: "Have been at least 300 ly from where your career started." },
  "Mel Brandon": { from: ["Elvira Martuuk"], invite: "An invitation from the Colonia Council.", unlock: "Hand in bounty vouchers worth 100,000 cr." },
  "Zacariah Nemo": { from: ["Elvira Martuuk"], invite: "An invitation from the Party of Yoru." },
  "Marco Qwent": { from: ["Elvira Martuuk"], invite: "An invitation from Sirius Corporation.", permit: true },
  "Chloe Sedesi": { from: ["Marco Qwent"], invite: "Have been at least 5,000 ly from where your career started." },
  "Lori Jameson": { from: ["Marco Qwent"], invite: "Combat rank Dangerous or above.", permit: true },
  "Professor Palin": { from: ["Marco Qwent"], invite: "Have been at least 5,000 ly from where your career started." },
  "The Dweller": { from: [], invite: "Have dealt with at least 5 black markets.", unlock: "Pay 500,000 cr." },
  "Marsha Hicks": { from: ["The Dweller"], invite: "Explorer rank Surveyor or above." },
  "Lei Cheung": { from: ["The Dweller"], invite: "Have traded in more than 50 markets." },
  "Ram Tah": { from: ["Lei Cheung"], invite: "Explorer rank Surveyor or above." },
  "Tod 'The Blaster' McQuinn": { from: [], invite: "More than 15 bounty vouchers earned.", unlock: "Hand in bounty vouchers worth 100,000 cr." },
  "Petra Olmanova": { from: ["Tod 'The Blaster' McQuinn"], invite: "Combat rank Expert or above." },
  "Selene Jean": { from: ["Tod 'The Blaster' McQuinn"], invite: "Have mined at least 500 t of ore." },
  "Bill Turner": {
    from: ["Selene Jean"],
    invite: "The Alioth permit: Friendly with the Alliance and Allied with the Alioth Independents.",
    permit: true,
  },
  "Didi Vatermann": { from: ["Selene Jean"], invite: "Trade rank Merchant or above." },
  "Liz Ryder": { from: [], invite: "Cordial or Friendly with the Eurybia Blue Mafia." },
  "Etienne Dorn": { from: ["Liz Ryder"], invite: "Trade rank Dealer or above." },
  "Hera Tani": { from: ["Liz Ryder"], invite: "Imperial Navy rank Outsider or above." },
  "Broo Tarquin": { from: ["Hera Tani"], invite: "Combat rank Competent or above." },
  "Tiana Fortune": { from: ["Hera Tani"], invite: "Friendly with the Empire.", permit: true },

  // On foot (Odyssey): the unlock is a deed; a referral to the next one is a gift of items.
  "Hero Ferrari": { from: [], unlock: "Complete 10 conflict zones on foot.", referral: "5 Settlement Defence Plans, for Wellington Beck." },
  "Wellington Beck": {
    from: ["Hero Ferrari"],
    unlock: "Sell 15 in all of Multimedia Entertainment, Classic Entertainment and Cat Media to bartenders.",
    referral: "5 Insight Entertainment Suites, for Uma Laszlo.",
  },
  "Uma Laszlo": { from: ["Wellington Beck"], unlock: "Be Unfriendly or worse with Sirius Corporation." },
  "Jude Navarro": { from: [], unlock: "Complete 10 restore or reactivation missions.", referral: "5 Genetic Repair Meds, for Terra Velasquez." },
  "Terra Velasquez": { from: ["Jude Navarro"], unlock: "Complete 6 covert theft or covert heist missions.", referral: "15 Financial Projections, for Oden Geiger." },
  "Oden Geiger": { from: ["Terra Velasquez"], unlock: "Sell 20 in all of Biological Samples, Employee Genetic Data and Genetic Research to bartenders." },
  "Domino Green": { from: [], unlock: "Travel 100 ly in Apex shuttles.", referral: "5 Push, for Kit Fowler." },
  "Kit Fowler": { from: ["Domino Green"], unlock: "Sell 5 Opinion Polls to bartenders.", referral: "5 Surveillance Equipment, for Yarden Bond." },
  "Yarden Bond": { from: ["Kit Fowler"], unlock: "Sell 5 Smear Campaign Plans to bartenders." },
  "Eleanor Bresa": { from: [], unlock: "Visit 5 settlements in Colonia.", referral: "10 Digital Designs, for Yi Shen." },
  "Rosa Dayette": { from: [], unlock: "Sell 10 Culinary Recipes or Cocktail Recipes in all at stations in Colonia.", referral: "10 Manufacturing Instructions, for Yi Shen." },
  Baltanos: { from: [], unlock: "Friendly with the Colonia Council.", referral: "10 Faction Associates, for Yi Shen." },
  "Yi Shen": { from: ["Baltanos", "Eleanor Bresa", "Rosa Dayette"], unlock: "The referrals of Baltanos, Eleanor Bresa and Rosa Dayette." },
};

/** Engineers in the order the game reveals them (this file's order); any the file misses, after, by name. */
export function revealOrder(names: readonly string[]): string[] {
  const known = Object.keys(ENGINEER_ACCESS);
  const rank = (n: string) => {
    const i = known.indexOf(n);
    return i < 0 ? known.length : i;
  };
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
