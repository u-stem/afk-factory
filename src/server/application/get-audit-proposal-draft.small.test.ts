import { describe, expect, test } from "bun:test";

import { createGetAuditProposalDraft } from "@/server/application/get-audit-proposal-draft";
import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import type { AuditSightingPlace } from "@/server/domain/audit-proposal";

type AskedRef = Parameters<AuditProposalStore["findingTexts"]>[0][number];

function sighting(overrides: Partial<AuditSightingPlace>): AuditSightingPlace {
  return {
    workItemId: "audit-a",
    workItemNumber: 41,
    pullRequest: null,
    findingIndex: 0,
    severity: "moderate",
    at: new Date("2026-12-03T01:00:00.000Z"),
    ...overrides,
  };
}

function setUp(sightings: readonly AuditSightingPlace[]) {
  const asked: AskedRef[][] = [];
  const proposals: Pick<AuditProposalStore, "source" | "findingTexts"> = {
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
      asked.push([...refs]);
      return refs.map((ref) =>
        ref.findingIndex === 9
          ? undefined
          : { title: `見出し${ref.findingIndex}`, body: "本文" },
      );
    },
  };
  return { get: createGetAuditProposalDraft({ proposals }), asked };
}

describe("createGetAuditProposalDraft", () => {
  test("answers not_found for a proposal that does not exist", () => {
    const { get } = setUp([]);

    expect(get(4)).toEqual({ ok: false, reason: "not_found" });
  });

  test("uses the title of the proposal", () => {
    const { get } = setUp([sighting({})]);

    expect(get(3)).toMatchObject({ ok: true, value: { title: "題" } });
  });

  test("reads the text of the findings that it shows, newest audit first", () => {
    const { get, asked } = setUp([
      sighting({
        workItemId: "old",
        findingIndex: 1,
        at: new Date("2026-12-01T00:00:00.000Z"),
      }),
      sighting({ workItemId: "new", findingIndex: 2 }),
    ]);

    get(3);

    expect(asked).toEqual([
      [
        { workItemId: "new", findingIndex: 2, severity: "moderate" },
        { workItemId: "old", findingIndex: 1, severity: "moderate" },
      ],
    ]);
  });

  test("quotes the text that it read", () => {
    const { get } = setUp([sighting({ findingIndex: 2 })]);
    const result = get(3);

    expect(result.ok && result.value.description).toContain("> 見出し2");
  });

  test("says that a finding could not be read", () => {
    const { get } = setUp([sighting({ findingIndex: 9 })]);
    const result = get(3);

    expect(result.ok && result.value.description).toContain(
      "この指摘の文は、読めませんでした。",
    );
  });
});
