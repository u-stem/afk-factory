import { describe, expect, test } from "bun:test";

import {
  ADD_FROM_PROPOSAL_TEXTS,
  createdItemText,
  dismissedHeading,
  dismissedText,
  DRAFT_FAILURE_TEXT,
  evidenceLines,
  findMovedProposal,
  focusTargetAfterMove,
  proposalAction,
  proposalFacts,
  proposalGroups,
  proposalsEmptyText,
  proposalsModel,
  pullRequestUrl,
  TREATMENT_FAILURE_TEXT,
  treatmentChangeHandler,
  treatmentTone,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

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
    workItem: null,
    ...overrides,
  };
}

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

  test("tells which work item accepting a proposal made", () => {
    expect(createdItemText(3, 94)).toBe("案 #3 の作業項目 #94 を作りました。");
  });

  test("counts the dismissed proposals in the heading of their group", () => {
    expect(dismissedHeading(3)).toBe("見送った案3件");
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

describe("proposalsEmptyText", () => {
  test("says that the setting is off when it is off", () => {
    expect(proposalsEmptyText(false)).toBe(
      "マージした PR の監査が切になっています。",
    );
  });

  test("says that no proposal was raised when the setting is on", () => {
    expect(proposalsEmptyText(true)).toBe("監査が挙げた改善の案はありません。");
  });
});

describe("proposalsModel", () => {
  test("has no empty text while there are proposals", () => {
    expect(
      proposalsModel({ proposals: [proposal()], enabled: true }).emptyText,
    ).toBeUndefined();
  });

  test("has the empty text when there is no proposal", () => {
    expect(proposalsModel({ proposals: [], enabled: true }).emptyText).toBe(
      "監査が挙げた改善の案はありません。",
    );
  });

  test("tells that the setting is off when there is no proposal", () => {
    expect(proposalsModel({ proposals: [], enabled: false }).emptyText).toBe(
      "マージした PR の監査が切になっています。",
    );
  });

  test("does not blame the setting while there are proposals of an earlier audit", () => {
    expect(
      proposalsModel({ proposals: [proposal()], enabled: false }).emptyText,
    ).toBeUndefined();
  });

  test("splits the live proposals from the dismissed ones", () => {
    const model = proposalsModel({
      proposals: [
        proposal({ number: 1 }),
        proposal({ number: 2, treatment: "dismissed" }),
      ],
      enabled: true,
    });

    expect([
      model.live.map((item) => item.number),
      model.dismissed.map((item) => item.number),
    ]).toEqual([[1], [2]]);
  });

  test("shows the list and a line between it and the dismissed group", () => {
    const model = proposalsModel({
      proposals: [
        proposal({ number: 1 }),
        proposal({ number: 2, treatment: "dismissed" }),
      ],
      enabled: true,
    });

    expect([model.showLive, model.separated]).toEqual([true, true]);
  });

  test("shows no list and no line when every proposal is dismissed", () => {
    const model = proposalsModel({
      proposals: [proposal({ treatment: "dismissed" })],
      enabled: true,
    });

    expect([model.showLive, model.separated]).toEqual([false, false]);
  });

  test("counts the dismissed proposals in the heading of their group", () => {
    expect(
      proposalsModel({
        proposals: [
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, treatment: "dismissed" }),
        ],
        enabled: true,
      }).dismissedHeading,
    ).toBe("見送った案2件");
  });

  test("has no group when nothing is dismissed", () => {
    expect(
      proposalsModel({ proposals: [proposal()], enabled: true })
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

describe("proposalAction", () => {
  const LINKED = { id: "item-93", number: 93, status: "todo" } as const;

  test("offers the button for an accepted proposal in the list that has no work item", () => {
    expect(
      proposalAction({
        section: "live",
        treatment: "accepted",
        workItem: null,
        saving: false,
      }),
    ).toEqual({ kind: "add" });
  });

  test.each(["open", "dismissed"] as const)(
    "offers nothing for a %s proposal that has no work item",
    (treatment) => {
      expect(
        proposalAction({
          section: "live",
          treatment,
          workItem: null,
          saving: false,
        }),
      ).toEqual({ kind: "none" });
    },
  );

  test("offers the link with the number and the status for a proposal that has a work item", () => {
    expect(
      proposalAction({
        section: "live",
        treatment: "accepted",
        workItem: LINKED,
        saving: false,
      }),
    ).toEqual({
      kind: "link",
      id: "item-93",
      number: "#93",
      status: "待機中",
    });
  });

  test.each(["open", "dismissed"] as const)(
    "offers the link for a %s proposal in the list too",
    (treatment) => {
      expect(
        proposalAction({
          section: "live",
          treatment,
          workItem: LINKED,
          saving: false,
        }).kind,
      ).toBe("link");
    },
  );

  test("names the status of a work item that is done", () => {
    expect(
      proposalAction({
        section: "live",
        treatment: "accepted",
        workItem: { ...LINKED, status: "done" },
        saving: false,
      }),
    ).toMatchObject({ status: "完了" });
  });

  test("offers nothing in the folded section, even with a work item", () => {
    expect(
      proposalAction({
        section: "dismissed",
        treatment: "dismissed",
        workItem: LINKED,
        saving: false,
      }),
    ).toEqual({ kind: "none" });
  });

  test("offers nothing in the folded section for an accepted proposal", () => {
    expect(
      proposalAction({
        section: "dismissed",
        treatment: "accepted",
        workItem: null,
        saving: false,
      }),
    ).toEqual({ kind: "none" });
  });

  test("offers nothing while the treatment is being saved", () => {
    expect(
      proposalAction({
        section: "live",
        treatment: "accepted",
        workItem: null,
        saving: true,
      }),
    ).toEqual({ kind: "none" });
  });

  test("offers the link even while the treatment is being saved", () => {
    expect(
      proposalAction({
        section: "live",
        treatment: "accepted",
        workItem: LINKED,
        saving: true,
      }).kind,
    ).toBe("link");
  });
});

describe("the texts of the add button", () => {
  test("names the button", () => {
    expect(ADD_FROM_PROPOSAL_TEXTS.button).toBe("作業項目を足す");
  });

  test("says in a sentence that the draft is being made", () => {
    expect(ADD_FROM_PROPOSAL_TEXTS.pending).toBe("下書きを作成中");
  });

  test("tells a failure to make the draft with the style of the other failures", () => {
    expect(DRAFT_FAILURE_TEXT).toBe(
      "作業項目の下書きを作れませんでした。もう一度お試しください。",
    );
  });
});
