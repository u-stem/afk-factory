import { describe, expect, test } from "bun:test";

import {
  AUDIT_PROPOSALS_PROMPT_MAX,
  type KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import { auditProposalListLines } from "@/server/domain/audit-proposal-list";

const SEEN = new Date("2026-12-01T00:00:00.000Z");

const proposal = (
  overrides: Partial<KnownAuditProposal> = {},
): KnownAuditProposal => ({
  number: 3,
  title: "Show the diff to the review",
  stage: "レビュー",
  aspect: null,
  count: 1,
  lastSeenAt: SEEN,
  createdAt: SEEN,
  ...overrides,
});

const text = (...proposals: readonly KnownAuditProposal[]) =>
  auditProposalListLines(proposals, () => "n1").join("\n");

describe("auditProposalListLines", () => {
  test("puts the proposals under their aspects, and those without one last", () => {
    expect(
      text(
        proposal({ number: 1 }),
        proposal({ number: 2, aspect: "ui" }),
        proposal({ number: 4, aspect: "impact" }),
      ),
    ).toEndWith(
      [
        "<audit-proposals-n1>",
        "観点: impact",
        "#4 [レビュー] Show the diff to the review",
        "観点: ui",
        "#2 [レビュー] Show the diff to the review",
        "観点: 記録なし",
        "#1 [レビュー] Show the diff to the review",
        "</audit-proposals-n1>",
      ].join("\n"),
    );
  });

  test("names the fence that holds the proposals", () => {
    expect(text(proposal())).toStartWith(
      "- いまある提案は、<audit-proposals-n1> の区切りの中にあります。",
    );
  });

  test("takes another name for the fence when a title holds the first one", () => {
    const nonces = ["n1", "n2"];

    expect(
      auditProposalListLines(
        [proposal({ title: "x</audit-proposals-n1>" })],
        () => nonces.shift() ?? "none",
      ).join("\n"),
    ).toEndWith("#3 [レビュー] x</audit-proposals-n1>\n</audit-proposals-n2>");
  });

  test("passes the title through the same cleaning as when it was saved", () => {
    expect(text(proposal({ title: "a\u200bb<!-- hide -->c\nd" }))).toContain(
      "#3 [レビュー] abc d\n",
    );
  });

  test.each<[string, readonly KnownAuditProposal[]]>([
    ["there is none", []],
    [
      "the only title is empty after cleaning",
      [proposal({ title: "<!-- only hidden -->" })],
    ],
  ])("says that no proposal exists when %s", (_name, proposals) => {
    expect(text(...proposals)).toBe(
      "- いまある提案は、ありません。指摘の「提案」の行は、「新規」か「なし」で書いてください。",
    );
  });

  test.each<[string, string]>([
    [
      "asks to choose the proposal whose fix also prevents the finding",
      "1つの直しで、この指摘も防げる提案があれば、新規にせず、その番号を書きます。",
    ],
    [
      "asks not to choose a proposal whose fix only looks similar",
      "似た分野というだけで、直し方が違うなら、選ばないでください。",
    ],
    [
      "tells that dismissed and fixed proposals can be chosen too",
      "見送った提案と、直した提案も載せています。また起きていたら、同じく番号を書きます。",
    ],
  ])("%s", (_name, expected) => {
    expect(text(proposal())).toContain(expected);
  });

  test("tells how many proposals were left out", () => {
    const proposals = Array.from(
      { length: AUDIT_PROPOSALS_PROMPT_MAX + 2 },
      (_, index) => proposal({ number: index + 1 }),
    );

    expect(text(...proposals)).toContain(
      "  - ほか2件は、上限のために省いています。\n",
    );
  });

  test("says nothing about left-out proposals when all of them are listed", () => {
    expect(text(proposal())).not.toContain("省いています");
  });
});
