import { describe, expect, test } from "bun:test";

import { createGetAuditProposal } from "@/server/application/get-audit-proposal";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type {
  AuditProposalLink,
  AuditSightingPlace,
} from "@/server/domain/audit-proposal";

const OLD = new Date("2026-12-01T00:00:00.000Z");
const NEW = new Date("2026-12-03T00:00:00.000Z");

function place(overrides: Partial<AuditSightingPlace>): AuditSightingPlace {
  return {
    workItemId: "audit-a",
    workItemNumber: 41,
    pullRequest: null,
    findingIndex: 0,
    severity: "moderate",
    at: OLD,
    ...overrides,
  };
}

const LINK: AuditProposalLink = {
  proposalNumber: 3,
  workItem: { id: "item-90", number: 90, status: "done", finishedAt: OLD },
  seenAt: [OLD, NEW],
};

function setUp(sightings: readonly AuditSightingPlace[]) {
  const asked: Parameters<AuditProposalStore["findingTexts"]>[0][] = [];
  const get = createGetAuditProposal({
    proposals: {
      source: (number) =>
        number === 3
          ? {
              number: 3,
              title: "題",
              stage: "レビュー",
              treatment: "open",
              sightings,
            }
          : undefined,
      findingTexts: (refs) => {
        asked.push(refs);
        return refs.map((ref) =>
          ref.findingIndex === 9
            ? undefined
            : {
                title: `【中】見出し${ref.findingIndex}`,
                body: "防げた段: 実装\n直す所: 両方\n改善案: #3\n\n本文",
              },
        );
      },
      link: () => LINK,
    },
  });
  return { get, asked };
}

describe("createGetAuditProposal", () => {
  test("answers nothing for a proposal that does not exist", () => {
    expect(setUp([place({})]).get(4)).toBeUndefined();
  });

  test("answers nothing for a proposal whose findings are all gone", () => {
    expect(setUp([]).get(3)).toBeUndefined();
  });

  test("reads the findings from the newest audit", () => {
    const { get, asked } = setUp([
      place({ findingIndex: 1 }),
      place({ workItemId: "audit-b", findingIndex: 2, at: NEW }),
    ]);

    get(3);

    expect(asked).toEqual([
      [
        { workItemId: "audit-b", findingIndex: 2, severity: "moderate" },
        { workItemId: "audit-a", findingIndex: 1, severity: "moderate" },
      ],
    ]);
  });

  test("keeps only the text that a person reads", () => {
    expect(setUp([place({})]).get(3)?.findings[0]?.text).toEqual({
      title: "見出し0",
      body: "本文",
    });
  });

  test("keeps a finding whose text cannot be read", () => {
    expect(setUp([place({ findingIndex: 9 })]).get(3)?.findings).toMatchObject([
      { workItemId: "audit-a", text: null },
    ]);
  });

  test("carries the linked item and how often the proposal came after it", () => {
    expect(setUp([place({})]).get(3)).toEqual(
      expect.objectContaining({ workItem: LINK.workItem, recurrences: 1 }),
    );
  });
});
