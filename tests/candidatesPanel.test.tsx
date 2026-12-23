/**
 * @vitest-environment jsdom
 *
 * What the candidate list says when no likely species is left to show.
 */
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CandidatesPanel } from "../src/client/bodyPane/CandidatesPanel";
import { EMPTY_EXO_FILTER } from "../src/shared/exoFilter";
import { UiFeedbackProvider } from "../src/client/ui/feedback";

const nothing = () => {};
const text = (over: Partial<ComponentProps<typeof CandidatesPanel>>) => {
  const props = {
    body: { state: { biologicalSignals: 2 }, matches: [{}] },
    sc: null,
    comparisonBodySummary: "",
    likelyMatches: [],
    unlikelyMatches: [],
    likelyGroups: [],
    unlikelyGroups: [],
    unknownSlots: [],
    candidateView: "rows",
    compactCandidateView: true,
    setCompactCandidateView: nothing,
    filter: EMPTY_EXO_FILTER,
    filterView: { match: true, shown: [], hidden: [], bodyReason: null },
    onOpenFilter: nothing,
    evidenceOnly: false,
    setEvidenceOnly: nothing,
    evidenceCount: 0,
    showUnlikely: false,
    setShowUnlikely: nothing,
    ...over,
  } as unknown as ComponentProps<typeof CandidatesPanel>;
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <UiFeedbackProvider>
      <CandidatesPanel {...props} />
    </UiFeedbackProvider>,
  );
  return host.querySelector("p.dim.tiny")?.textContent;
};

it("points at the unlikely rows below only when there are some", () => {
  const two = [{}, {}] as unknown as ComponentProps<typeof CandidatesPanel>["unlikelyMatches"];
  expect(text({ unlikelyMatches: two })).toContain("the 2 candidate(s) below");
  expect(text({})).toContain("your filter leaves out the candidates");
  expect(text({})).not.toContain("below");
  expect(text({ evidenceOnly: true, unlikelyMatches: two })).toBe("Nothing here is confirmed yet.");
});
