import { describe, expect, test } from "bun:test";

import {
  auditCountGroup,
  auditEmptyText,
  auditTabModel,
  dismissedHeading,
  dismissedText,
  evidenceLines,
  findMovedProposal,
  focusTargetAfterMove,
  proposalFacts,
  proposalGroups,
  pullRequestUrl,
  TREATMENT_FAILURE_TEXT,
  treatmentChangeHandler,
  treatmentTone,
} from "@/client/features/stats/lib/audit-view";
import type { AuditProposal, AuditProposals } from "@/shared/api-types";

const NOW = new Date("2026-12-15T03:00:00.000Z");
const TIME_ZONE = "Asia/Tokyo";

function proposal(overrides: Partial<AuditProposal> = {}): AuditProposal {
  return {
    number: 3,
    title: "Show the diff to the review",
    stage: "レビュー",
    treatment: "open",
    count: 2,
    severity: "moderate",
    firstAt: "2026-12-01T01:00:00.000Z",
    lastAt: "2026-12-13T01:00:00.000Z",
    evidence: [
      {
        workItemId: "audit-41",
        workItemNumber: 41,
        pullRequest: "acme/web#7",
        severity: "moderate",
        fixTarget: "ファクトリーの仕組み",
        at: "2026-12-13T01:00:00.000Z",
      },
      {
        workItemId: "audit-38",
        workItemNumber: 38,
        pullRequest: null,
        severity: "minor",
        fixTarget: "両方",
        at: "2026-12-01T01:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

function audits(
  overrides: Partial<AuditProposals["audits"]> = {},
): AuditProposals["audits"] {
  return { total: 5, clean: 2, found: 3, unreadable: 0, ...overrides };
}

describe("auditCountGroup", () => {
  test("names the group by what it counts", () => {
    expect(auditCountGroup(audits()).title).toBe("監査の数");
  });

  test("lists the whole, the clean and the found audits", () => {
    expect(
      auditCountGroup(audits()).rows.map((row) => [row.label, row.value]),
    ).toEqual([
      ["全体", "5"],
      ["問題なし", "2"],
      ["指摘あり", "3"],
    ]);
  });

  test("adds the findings that could not be read when there are some", () => {
    expect(auditCountGroup(audits({ unreadable: 2 })).rows.at(-1)).toEqual({
      id: "unreadable",
      label: "読めなかった指摘",
      value: "2",
    });
  });

  test("leaves them out when there is none", () => {
    expect(auditCountGroup(audits()).rows.map((row) => row.id)).toEqual([
      "total",
      "clean",
      "found",
    ]);
  });
});

describe("auditEmptyText", () => {
  test("says that the setting is off when nothing was audited", () => {
    expect(auditEmptyText({ enabled: false, auditTotal: 0 })).toBe(
      "マージした PR の監査が切になっています。",
    );
  });

  test("says that the period has no audit when the setting is on", () => {
    expect(auditEmptyText({ enabled: true, auditTotal: 0 })).toBe(
      "この期間に、監査はありません。",
    );
  });

  test("says that the audits raised no proposal when there were audits", () => {
    expect(auditEmptyText({ enabled: true, auditTotal: 3 })).toBe(
      "この期間に、監査が挙げた改善の案はありません。",
    );
  });

  test("does not blame the setting when an earlier audit ran in the period", () => {
    expect(auditEmptyText({ enabled: false, auditTotal: 3 })).toBe(
      "この期間に、監査が挙げた改善の案はありません。",
    );
  });
});

describe("proposalGroups", () => {
  test("keeps the order of the server within each group", () => {
    const groups = proposalGroups([
      proposal({ number: 1 }),
      proposal({ number: 2, treatment: "dismissed" }),
      proposal({ number: 3, treatment: "accepted" }),
      proposal({ number: 4, treatment: "dismissed" }),
    ]);

    expect([
      groups.live.map((item) => item.number),
      groups.dismissed.map((item) => item.number),
    ]).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  test("keeps an accepted proposal among the live ones", () => {
    expect(
      proposalGroups([proposal({ treatment: "accepted" })]).live,
    ).toHaveLength(1);
  });

  test("returns two empty groups for no proposal", () => {
    expect(proposalGroups([])).toEqual({ live: [], dismissed: [] });
  });
});

describe("proposalFacts", () => {
  test("names the number, the weight, the stage and the last day", () => {
    expect(proposalFacts(proposal(), NOW, TIME_ZONE)).toEqual({
      number: "#3",
      details: ["重さ 中", "防げた段 レビュー", "最後 12月13日"],
    });
  });

  test("adds the year to a last day of another year", () => {
    expect(
      proposalFacts(
        proposal({ lastAt: "2025-12-13T01:00:00.000Z" }),
        NOW,
        TIME_ZONE,
      ).details.at(-1),
    ).toBe("最後 2025年12月13日");
  });

  test("writes the day in the time zone it was given", () => {
    expect(
      proposalFacts(
        proposal({ lastAt: "2026-12-13T16:00:00.000Z" }),
        NOW,
        TIME_ZONE,
      ).details.at(-1),
    ).toBe("最後 12月14日");
  });
});

describe("pullRequestUrl", () => {
  test("points at the pull request on GitHub", () => {
    expect(pullRequestUrl("acme/web#7")).toBe(
      "https://github.com/acme/web/pull/7",
    );
  });

  test.each([
    ["no number", "acme/web"],
    ["no repository", "#7"],
    ["a path in the repository", "acme/web/x#7"],
    ["a letter for the number", "acme/web#x"],
    ["a space", "acme/web #7"],
    ["an empty text", ""],
  ])("gives nothing for %s", (_case, text) => {
    expect(pullRequestUrl(text)).toBeUndefined();
  });
});

describe("evidenceLines", () => {
  test("lists the audits as they came, with the number to show", () => {
    expect(
      evidenceLines(proposal(), NOW, TIME_ZONE).map((line) => line.audit),
    ).toEqual([
      { id: "audit-41", text: "監査 #41" },
      { id: "audit-38", text: "監査 #38" },
    ]);
  });

  test("names the pull request and where it is", () => {
    expect(evidenceLines(proposal(), NOW, TIME_ZONE)[0]?.pullRequest).toEqual({
      kind: "link",
      text: "acme/web#7",
      url: "https://github.com/acme/web/pull/7",
    });
  });

  test("gives no pull request when the run is gone", () => {
    expect(evidenceLines(proposal(), NOW, TIME_ZONE)[1]?.pullRequest).toEqual({
      kind: "none",
    });
  });

  test("writes the weight, the target and the time of the finding", () => {
    expect(
      evidenceLines(proposal(), NOW, TIME_ZONE).map((line) => [
        line.severity,
        line.fixTarget,
        line.at,
      ]),
    ).toEqual([
      ["重さ 中", "直す所 ファクトリーの仕組み", "12月13日 10:00"],
      ["重さ 軽微", "直す所 両方", "12月1日 10:00"],
    ]);
  });

  test("keeps the pull request as text when its form is not known", () => {
    expect(
      evidenceLines(
        proposal({
          evidence: [
            {
              workItemId: "audit-1",
              workItemNumber: 1,
              pullRequest: "unknown",
              severity: "minor",
              fixTarget: "両方",
              at: "2026-12-13T01:00:00.000Z",
            },
          ],
        }),
        NOW,
        TIME_ZONE,
      )[0]?.pullRequest,
    ).toEqual({ kind: "text", text: "unknown" });
  });
});

describe("treatmentChangeHandler", () => {
  test.each(["open", "accepted", "dismissed"])(
    "passes %s on as the treatment",
    (value) => {
      const seen: string[] = [];

      treatmentChangeHandler((treatment) => seen.push(treatment))(value);

      expect(seen).toEqual([value]);
    },
  );

  test("ignores a value that is not a treatment", () => {
    const seen: string[] = [];

    treatmentChangeHandler((treatment) => seen.push(treatment))("later");

    expect(seen).toEqual([]);
  });
});

describe("the sentences about the treatment", () => {
  test("names the failure to change it", () => {
    expect(TREATMENT_FAILURE_TEXT).toBe(
      "案の扱いを変えられませんでした。もう一度お試しください。",
    );
  });

  test("tells which proposal was dismissed", () => {
    expect(dismissedText(12)).toBe("案 #12 を見送りました。");
  });

  test("counts the dismissed proposals in the heading of their group", () => {
    expect(dismissedHeading(3)).toBe("見送った案 3 件");
  });
});

describe("treatmentTone", () => {
  test("mutes the title of a dismissed proposal", () => {
    expect(treatmentTone("dismissed").titleMuted).toBe(true);
  });

  test.each(["open", "accepted"] as const)(
    "keeps the title of a %s proposal in the normal color",
    (treatment) => {
      expect(treatmentTone(treatment).titleMuted).toBe(false);
    },
  );

  test("makes the word of an accepted proposal bold", () => {
    expect(treatmentTone("accepted").selectBold).toBe(true);
  });

  test.each(["open", "dismissed"] as const)(
    "keeps the word of a %s proposal normal",
    (treatment) => {
      expect(treatmentTone(treatment).selectBold).toBe(false);
    },
  );
});

describe("auditTabModel", () => {
  function report(proposals: AuditProposal[], total = 5): AuditProposals {
    return { audits: audits({ total }), proposals };
  }

  test("puts the counts of the audits first", () => {
    expect(
      auditTabModel({ report: report([proposal()]), enabled: true }).counts,
    ).toEqual(auditCountGroup(audits()));
  });

  test("has no empty text while there are proposals", () => {
    expect(
      auditTabModel({ report: report([proposal()]), enabled: true }).emptyText,
    ).toBeUndefined();
  });

  test("has the empty text when there is no proposal", () => {
    expect(auditTabModel({ report: report([]), enabled: true }).emptyText).toBe(
      "この期間に、監査が挙げた改善の案はありません。",
    );
  });

  test("tells that the setting is off when nothing was audited", () => {
    expect(
      auditTabModel({ report: report([], 0), enabled: false }).emptyText,
    ).toBe("マージした PR の監査が切になっています。");
  });

  test("splits the live proposals from the dismissed ones", () => {
    const model = auditTabModel({
      report: report([
        proposal({ number: 1 }),
        proposal({ number: 2, treatment: "dismissed" }),
      ]),
      enabled: true,
    });

    expect([
      model.live.map((item) => item.number),
      model.dismissed.map((item) => item.number),
    ]).toEqual([[1], [2]]);
  });

  test("shows the list and a line between it and the dismissed group", () => {
    const model = auditTabModel({
      report: report([
        proposal({ number: 1 }),
        proposal({ number: 2, treatment: "dismissed" }),
      ]),
      enabled: true,
    });

    expect([model.showLive, model.separated]).toEqual([true, true]);
  });

  test("shows no list and no line when every proposal is dismissed", () => {
    const model = auditTabModel({
      report: report([proposal({ treatment: "dismissed" })]),
      enabled: true,
    });

    expect([model.showLive, model.separated]).toEqual([false, false]);
  });

  test("counts the dismissed proposals in the heading of their group", () => {
    expect(
      auditTabModel({
        report: report([
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, treatment: "dismissed" }),
        ]),
        enabled: true,
      }).dismissedHeading,
    ).toBe("見送った案 2 件");
  });

  test("has no group when nothing is dismissed", () => {
    expect(
      auditTabModel({ report: report([proposal()]), enabled: true })
        .dismissedHeading,
    ).toBeNull();
  });
});

describe("focusTargetAfterMove", () => {
  test("goes to the next row of the section the row left", () => {
    expect(
      focusTargetAfterMove({
        before: [1, 2, 3],
        moved: 2,
        hasDismissedGroup: true,
      }),
    ).toEqual({ kind: "row", number: 3 });
  });

  test("goes to the previous row when the row was the last one", () => {
    expect(
      focusTargetAfterMove({
        before: [1, 2, 3],
        moved: 3,
        hasDismissedGroup: true,
      }),
    ).toEqual({ kind: "row", number: 2 });
  });

  test("goes to the first of the rest when the row was the first one", () => {
    expect(
      focusTargetAfterMove({
        before: [1, 2],
        moved: 1,
        hasDismissedGroup: true,
      }),
    ).toEqual({ kind: "row", number: 2 });
  });

  test("goes to the heading of the dismissed group when no row is left", () => {
    expect(
      focusTargetAfterMove({ before: [4], moved: 4, hasDismissedGroup: true }),
    ).toEqual({ kind: "dismissed-heading" });
  });

  test("goes to the row itself when the dismissed group is gone and no row is left", () => {
    expect(
      focusTargetAfterMove({
        before: [4],
        moved: 4,
        hasDismissedGroup: false,
      }),
    ).toEqual({ kind: "row", number: 4 });
  });
});

describe("findMovedProposal", () => {
  test("finds a proposal that was dismissed", () => {
    expect(
      findMovedProposal(
        [proposal({ number: 1 }), proposal({ number: 2 })],
        [
          proposal({ number: 1 }),
          proposal({ number: 2, treatment: "dismissed" }),
        ],
      ),
    ).toEqual({ moved: 2, left: [1, 2] });
  });

  test("finds a proposal that was chosen again from the dismissed group", () => {
    expect(
      findMovedProposal(
        [
          proposal({ number: 1 }),
          proposal({ number: 2, treatment: "dismissed" }),
        ],
        [proposal({ number: 1 }), proposal({ number: 2 })],
      ),
    ).toEqual({ moved: 2, left: [2] });
  });

  test("finds nothing when a proposal only changed between the live treatments", () => {
    expect(
      findMovedProposal(
        [proposal({ number: 1 })],
        [proposal({ number: 1, treatment: "accepted" })],
      ),
    ).toBeUndefined();
  });

  test("finds nothing when a proposal left the period", () => {
    expect(findMovedProposal([proposal({ number: 1 })], [])).toBeUndefined();
  });

  test("finds the first when several moved", () => {
    expect(
      findMovedProposal(
        [proposal({ number: 1 }), proposal({ number: 2 })],
        [
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, treatment: "dismissed" }),
        ],
      )?.moved,
    ).toBe(1);
  });
});
