/**
 * First step of every `dist:*` script (plan 2.4): refuse to build a tree `npm run gate` has not passed.
 * The owner's build (EDEXO_OWNER_TOOLS=1) goes on without it: it never ships, and a release checks the stamp itself.
 * EDEXO_SKIP_GATE=1 builds any other one anyway. Both say so.
 */
import { stampProblem } from "./gateStamp.mjs";

const problem = stampProblem();
const anyway = ["EDEXO_OWNER_TOOLS", "EDEXO_SKIP_GATE"].find((k) => process.env[k] === "1");
if (!problem) {
  console.log("gate-check: this tree passed the gate");
} else if (anyway) {
  console.warn(`gate-check: ${problem}; building anyway (${anyway}=1)`);
} else {
  console.error(`gate-check: ${problem}. Run "npm run gate" first (or EDEXO_SKIP_GATE=1 to build without it).`);
  process.exit(1);
}
