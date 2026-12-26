import { describe, expect, test } from "bun:test";

import {
  ADD_FROM_PROPOSAL_TEXTS,
  createdItemText,
  dismissedHeading,
  dismissedText,
  DRAFT_FAILURE_TEXT,
  evidenceLines,
  FOCUS_MEMORY_MS,
  focusCandidatesAfterReload,
  focusMoveNow,
  linkedHeading,
  proposalAction,
  proposalFacts,
  proposalGroups,
  proposalSection,
  proposalsEmptyText,
  proposalsModel,
  pullRequestUrl,
  rowNumberOf,
  TREATMENT_FAILURE_TEXT,
  treatmentChangeHandler,
  treatmentTone,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

const LINKED_ITEM = { id: "item-93", number: 93, status: "todo" } as const;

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
    recurred: false,
    ...overrides,
  };
}

describe("proposalSection", () => {
  test.each([
    ["open", null, false, "live"],
    ["accepted", null, false, "live"],
    ["dismissed", null, false, "dismissed"],
    ["open", LINKED_ITEM, false, "linked"],
    ["accepted", LINKED_ITEM, false, "linked"],
    ["dismissed", LINKED_ITEM, false, "dismissed"],
    ["open", LINKED_ITEM, true, "live"],
    ["accepted", LINKED_ITEM, true, "live"],
    ["dismissed", LINKED_ITEM, true, "dismissed"],
  ] as const)(
    "puts a %s proposal with item %p and recurred %p in %p",
    (treatment, workItem, recurred, section) => {
      expect(proposalSection(proposal({ treatment, workItem, recurred }))).toBe(
        section,
      );
    },
  );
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

  test("puts a proposal that became a work item in its own group", () => {
    const groups = proposalGroups([
      proposal({ number: 1 }),
      proposal({ number: 2, workItem: LINKED_ITEM }),
      proposal({ number: 3, workItem: LINKED_ITEM, recurred: true }),
    ]);

    expect([
      groups.live.map((item) => item.number),
      groups.linked.map((item) => item.number),
    ]).toEqual([[1, 3], [2]]);
  });

  test("keeps an accepted proposal among the live ones", () => {
    expect(
      proposalGroups([proposal({ treatment: "accepted" })]).live,
    ).toHaveLength(1);
  });

  test("returns two empty groups for no proposal", () => {
    expect(proposalGroups([])).toEqual({ live: [], linked: [], dismissed: [] });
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

describe("the mark of a recurrence in proposalFacts", () => {
  const recurred = proposal({ workItem: LINKED_ITEM, recurred: true });

  test("adds the mark to the end of the details of a listed proposal", () => {
    expect(proposalFacts(recurred, NOW, TIME_ZONE).details.at(-1)).toBe(
      "完了後に再発",
    );
  });

  test("adds no mark to a proposal that did not recur", () => {
    expect(proposalFacts(proposal(), NOW, TIME_ZONE).details).toHaveLength(3);
  });

  test("adds no mark to a dismissed proposal, whose link is not shown", () => {
    expect(
      proposalFacts({ ...recurred, treatment: "dismissed" }, NOW, TIME_ZONE)
        .details,
    ).toHaveLength(3);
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
      { id: "audit-41", text: "監査 AFK-41" },
      { id: "audit-38", text: "監査 AFK-38" },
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
    expect(createdItemText(3, 94)).toBe(
      "案 #3 の作業項目 AFK-94 を作りました。",
    );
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
    expect(proposalsEmptyText(true)).toBe("監査が挙げた改善案はありません。");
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
      "監査が挙げた改善案はありません。",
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
      model.collapsed.map((group) =>
        group.proposals.map((item) => item.number),
      ),
    ]).toEqual([[1], [[2]]]);
  });

  test("shows the list and a line between it and the dismissed group", () => {
    const model = proposalsModel({
      proposals: [
        proposal({ number: 1 }),
        proposal({ number: 2, treatment: "dismissed" }),
      ],
      enabled: true,
    });

    expect([model.showLive, model.collapsed[0]?.separated]).toEqual([
      true,
      true,
    ]);
  });

  test("shows no list and no line when every proposal is dismissed", () => {
    const model = proposalsModel({
      proposals: [proposal({ treatment: "dismissed" })],
      enabled: true,
    });

    expect([model.showLive, model.collapsed[0]?.separated]).toEqual([
      false,
      false,
    ]);
  });

  test("counts the dismissed proposals in the heading of their group", () => {
    expect(
      proposalsModel({
        proposals: [
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, treatment: "dismissed" }),
        ],
        enabled: true,
      }).collapsed[0]?.heading,
    ).toBe("見送った案2件");
  });

  test("has no group when nothing is dismissed or linked", () => {
    expect(
      proposalsModel({ proposals: [proposal()], enabled: true }).collapsed,
    ).toEqual([]);
  });

  test("gives the group of linked proposals a heading with their count", () => {
    expect(
      proposalsModel({
        proposals: [
          proposal({ number: 1, workItem: LINKED_ITEM }),
          proposal({ number: 2, workItem: LINKED_ITEM, treatment: "accepted" }),
        ],
        enabled: true,
      }).collapsed.map((group) => [group.section, group.heading]),
    ).toEqual([["linked", "作業項目にした案2件"]]);
  });

  test("places the linked group above the dismissed group", () => {
    expect(
      proposalsModel({
        proposals: [
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, workItem: LINKED_ITEM }),
        ],
        enabled: true,
      }).collapsed.map((group) => group.section),
    ).toEqual(["linked", "dismissed"]);
  });

  test("draws a line above the dismissed group when only the linked group is above it", () => {
    expect(
      proposalsModel({
        proposals: [
          proposal({ number: 1, treatment: "dismissed" }),
          proposal({ number: 2, workItem: LINKED_ITEM }),
        ],
        enabled: true,
      }).collapsed.map((group) => group.separated),
    ).toEqual([false, true]);
  });

  test("keeps a recurred proposal in the list and out of the linked group", () => {
    expect(
      proposalsModel({
        proposals: [proposal({ workItem: LINKED_ITEM, recurred: true })],
        enabled: true,
      }).collapsed,
    ).toEqual([]);
  });
});

describe("linkedHeading", () => {
  test("names the group and counts its proposals", () => {
    expect(linkedHeading(3)).toBe("作業項目にした案3件");
  });
});

describe("focusCandidatesAfterReload", () => {
  const live = (number: number) => proposal({ number });
  const dismissed = (number: number) =>
    proposal({ number, treatment: "dismissed" });
  const linked = (number: number) =>
    proposal({ number, treatment: "accepted", workItem: LINKED_ITEM });

  // 行は、読み直しの1秒前に覚えたことにする。
  const NOW_MS = 1_000_000;

  function candidates(input: {
    before: readonly AuditProposal[];
    after: readonly AuditProposal[];
    focusedRow?: number | undefined;
    rememberedAt?: number;
  }) {
    const { focusedRow, rememberedAt = NOW_MS - 1_000, ...rest } = input;
    return focusCandidatesAfterReload({
      ...rest,
      focusedRow:
        focusedRow === undefined
          ? undefined
          : { number: focusedRow, at: rememberedAt },
      now: NOW_MS,
    });
  }

  test("goes to the next row of the section the row left, then to where the row went", () => {
    expect(
      candidates({
        before: [live(1), live(2), live(3)],
        after: [live(1), dismissed(2), live(3)],
        focusedRow: 2,
      }),
    ).toEqual([
      { kind: "row", number: 3 },
      { kind: "heading", section: "dismissed" },
      { kind: "main-heading" },
    ]);
  });

  test("goes to the previous row when the row was the last one", () => {
    expect(
      candidates({
        before: [live(1), live(2), live(3)],
        after: [live(1), live(2), dismissed(3)],
        focusedRow: 3,
      })[0],
    ).toEqual({ kind: "row", number: 2 });
  });

  test("goes to the first of the rest when the row was the first one", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [dismissed(1), live(2)],
        focusedRow: 1,
      })[0],
    ).toEqual({ kind: "row", number: 2 });
  });

  test("goes to the heading of the group the row went to when no row is left", () => {
    expect(
      candidates({
        before: [live(4)],
        after: [dismissed(4)],
        focusedRow: 4,
      }),
    ).toEqual([
      { kind: "heading", section: "dismissed" },
      { kind: "main-heading" },
    ]);
  });

  test("goes to the heading of the linked group when the row became a work item", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [live(1), linked(2)],
        focusedRow: 2,
      }),
    ).toEqual([
      { kind: "row", number: 1 },
      { kind: "heading", section: "linked" },
      { kind: "main-heading" },
    ]);
  });

  test("goes to the row itself when it came back to the list and none is left behind", () => {
    expect(
      candidates({
        before: [dismissed(4)],
        after: [live(4)],
        focusedRow: 4,
      }),
    ).toEqual([{ kind: "row", number: 4 }, { kind: "main-heading" }]);
  });

  test("goes to the next row of the folded group when the row left it", () => {
    expect(
      candidates({
        before: [dismissed(1), dismissed(2)],
        after: [live(1), dismissed(2)],
        focusedRow: 1,
      })[0],
    ).toEqual({ kind: "row", number: 2 });
  });

  test("goes back to the list when a recurred row left the linked group", () => {
    expect(
      candidates({
        before: [linked(1)],
        after: [proposal({ number: 1, workItem: LINKED_ITEM, recurred: true })],
        focusedRow: 1,
      })[0],
    ).toEqual({ kind: "row", number: 1 });
  });

  test("skips a row that left the section in the same reload", () => {
    expect(
      candidates({
        before: [live(1), live(2), live(3)],
        after: [linked(1), linked(2), live(3)],
        focusedRow: 1,
      })[0],
    ).toEqual({ kind: "row", number: 3 });
  });

  test("skips the rows that left in the same reload on the way back too", () => {
    expect(
      candidates({
        before: [live(1), live(2), live(3)],
        after: [linked(1), linked(2), linked(3)],
        focusedRow: 3,
      })[0],
    ).toEqual({ kind: "heading", section: "linked" });
  });

  test("decides by the row that had the focus when two rows moved", () => {
    expect(
      candidates({
        before: [live(1), live(2), live(3)],
        after: [linked(1), linked(2), live(3)],
        focusedRow: 2,
      })[0],
    ).toEqual({ kind: "row", number: 3 });
  });

  test("still decides for a row that was remembered exactly 30 seconds ago", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [live(1), dismissed(2)],
        focusedRow: 2,
        rememberedAt: NOW_MS - FOCUS_MEMORY_MS,
      })[0],
    ).toEqual({ kind: "row", number: 1 });
  });

  test("does nothing for a row that was remembered more than 30 seconds ago", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [live(1), dismissed(2)],
        focusedRow: 2,
        rememberedAt: NOW_MS - FOCUS_MEMORY_MS - 1,
      }),
    ).toEqual([]);
  });

  test("does nothing when no row ever had the focus", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [live(1), dismissed(2)],
      }),
    ).toEqual([]);
  });

  test("does nothing when only another row moved", () => {
    expect(
      candidates({
        before: [live(1), live(2)],
        after: [live(1), dismissed(2)],
        focusedRow: 1,
      }),
    ).toEqual([]);
  });

  test("does nothing when the row changed only between the treatments of the list", () => {
    expect(
      candidates({
        before: [live(1)],
        after: [proposal({ number: 1, treatment: "accepted" })],
        focusedRow: 1,
      }),
    ).toEqual([]);
  });

  test("does nothing when the row is no longer there", () => {
    expect(candidates({ before: [live(1)], after: [], focusedRow: 1 })).toEqual(
      [],
    );
  });

  test("does nothing when the row was not there before", () => {
    expect(candidates({ before: [], after: [live(1)], focusedRow: 1 })).toEqual(
      [],
    );
  });
});

describe("focusMoveNow", () => {
  const CANDIDATES = [{ kind: "main-heading" }] as const;

  test("moves the focus to the candidates when the focus is lost", () => {
    expect(focusMoveNow(CANDIDATES, true)).toEqual(CANDIDATES);
  });

  test("moves nothing while the focus is not lost", () => {
    expect(focusMoveNow(CANDIDATES, false)).toEqual([]);
  });
});

describe("FOCUS_MEMORY_MS", () => {
  test("is 30 seconds", () => {
    expect(FOCUS_MEMORY_MS).toBe(30_000);
  });
});

describe("rowNumberOf", () => {
  test("reads the number of a row", () => {
    expect(rowNumberOf("12")).toBe(12);
  });

  test.each([null, undefined, "", "x", "1.5", "-1"])(
    "reads nothing from %p",
    (value) => {
      expect(rowNumberOf(value)).toBeUndefined();
    },
  );
});

describe("proposalAction", () => {
  const LINK = { id: "item-93", number: "AFK-93", status: "着手待ち" };

  function action(overrides: Partial<Parameters<typeof proposalAction>[0]>) {
    return proposalAction({
      section: "live",
      treatment: "open",
      workItem: null,
      recurred: false,
      saving: false,
      ...overrides,
    });
  }

  test("offers the button for an accepted proposal in the list that has no work item", () => {
    expect(action({ treatment: "accepted" })).toEqual({
      link: null,
      add: true,
    });
  });

  test.each(["open", "dismissed"] as const)(
    "offers nothing for a %s proposal that has no work item",
    (treatment) => {
      expect(action({ treatment })).toEqual({ link: null, add: false });
    },
  );

  test("offers the link with the number and the status for a proposal in the linked group", () => {
    expect(
      action({
        section: "linked",
        treatment: "accepted",
        workItem: LINKED_ITEM,
      }),
    ).toEqual({ link: LINK, add: false });
  });

  test.each(["open", "dismissed"] as const)(
    "offers the link for a %s proposal in the linked group too",
    (treatment) => {
      expect(
        action({ section: "linked", treatment, workItem: LINKED_ITEM }).link,
      ).toEqual(LINK);
    },
  );

  test("names the status of a work item that is done", () => {
    expect(
      action({
        section: "linked",
        treatment: "accepted",
        workItem: { ...LINKED_ITEM, status: "done" },
      }).link?.status,
    ).toBe("完了");
  });

  test("offers the link and the button for an accepted proposal that recurred", () => {
    expect(
      action({
        treatment: "accepted",
        workItem: { ...LINKED_ITEM, status: "done" },
        recurred: true,
      }),
    ).toEqual({ link: { ...LINK, status: "完了" }, add: true });
  });

  test("offers only the link for a recurred proposal that is not accepted", () => {
    expect(
      action({
        treatment: "open",
        workItem: { ...LINKED_ITEM, status: "done" },
        recurred: true,
      }).add,
    ).toBe(false);
  });

  test("offers no button for a recurred proposal while the treatment is being saved", () => {
    expect(
      action({
        treatment: "accepted",
        workItem: { ...LINKED_ITEM, status: "done" },
        recurred: true,
        saving: true,
      }).add,
    ).toBe(false);
  });

  test("offers no button for a linked proposal that did not recur", () => {
    expect(action({ treatment: "accepted", workItem: LINKED_ITEM }).add).toBe(
      false,
    );
  });

  test("offers nothing in the folded section of dismissed proposals, even with a work item", () => {
    expect(
      action({
        section: "dismissed",
        treatment: "dismissed",
        workItem: LINKED_ITEM,
      }),
    ).toEqual({ link: null, add: false });
  });

  test("offers nothing in the folded section for an accepted proposal", () => {
    expect(action({ section: "dismissed", treatment: "accepted" })).toEqual({
      link: null,
      add: false,
    });
  });

  test("offers nothing while the treatment is being saved", () => {
    expect(action({ treatment: "accepted", saving: true })).toEqual({
      link: null,
      add: false,
    });
  });

  test("offers the link even while the treatment is being saved", () => {
    expect(
      action({
        section: "linked",
        treatment: "accepted",
        workItem: LINKED_ITEM,
        saving: true,
      }).link,
    ).toEqual(LINK);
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
