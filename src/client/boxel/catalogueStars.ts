/**
 * Why a boxel's number can have no system to fly: the Boxels table's row, and every count that leaves such numbers out,
 * say it in the same words.
 */
export const catalogueStarsTitle = (n: number): string =>
  n === 1
    ? "This number belongs to a catalogue star (HIP, HR, Gliese …): it carries its catalogue name in the game, and no system is called by this boxel name"
    : "These numbers belong to catalogue stars (HIP, HR, Gliese …): they carry their catalogue names in the game, and no system is called by these boxel names";
