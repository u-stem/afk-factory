import { describe, expect, test } from "bun:test";

import { AUDIT_SEVERITIES } from "@/server/domain/audit-attribution";
import {
  AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX,
  AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX,
  AUDIT_PROPOSAL_DRAFT_FINDINGS_MAX,
  AUDIT_PROPOSAL_DRAFT_MAX,
  type AuditFindingText,
  type AuditProposalSource,
  type AuditSightingPlace,
} from "@/server/domain/audit-proposal";
import {
  auditProposalDraft,
  selectDraftSightings,
  SEVERITY_WORDS,
} from "@/server/domain/audit-proposal-draft";
import { AUDIT_SEVERITY_MARKS } from "@/server/domain/audit-verdict";
import { DESCRIPTION_MAX_LENGTH } from "@/server/domain/work-item";

function sighting(
  overrides: Partial<AuditSightingPlace> = {},
): AuditSightingPlace {
  return {
    workItemId: "audit-a",
    workItemNumber: 41,
    pullRequest: "acme/web#7",
    startedAt: new Date("2026-12-02T01:00:00.000Z"),
    findingIndex: 0,
    severity: "moderate",
    at: new Date("2026-12-03T01:00:00.000Z"),
    ...overrides,
  };
}

function source(
  sightings: readonly AuditSightingPlace[],
  overrides: Partial<AuditProposalSource> = {},
): AuditProposalSource {
  return {
    number: 3,
    title: "レビューに差分を渡す",
    stage: "レビュー",
    treatment: "open",
    workItem: null,
    sightings,
    ...overrides,
  };
}

const TEXT: AuditFindingText = {
  title: "【中】差分が渡っていない",
  body: "防げた段: レビュー\n直す所: ファクトリーの仕組み\n提案: AFK-3\n\n差分を渡す。",
};

// `text` が null なら、報告から指摘の文を読めなかったものとして渡す。
const LONG: AuditFindingText = {
  title: "t".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX),
  body: "a\n".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX / 2),
};

function draftOf(
  sightings: readonly AuditSightingPlace[],
  text: AuditFindingText | null = TEXT,
) {
  return auditProposalDraft({
    source: source(sightings),
    findings: selectDraftSightings(source(sightings)).map((found) => ({
      sighting: found,
      text: text ?? undefined,
    })),
    fixes: [],
  });
}

describe("selectDraftSightings", () => {
  test("lists the newest audit first", () => {
    const found = selectDraftSightings(
      source([
        sighting({ workItemId: "a", at: new Date("2026-12-01T00:00:00.000Z") }),
        sighting({ workItemId: "b", at: new Date("2026-12-02T00:00:00.000Z") }),
      ]),
    );

    expect(found.map((item) => item.workItemId)).toEqual(["b", "a"]);
  });

  test("puts the audit with the larger number first when the times are equal", () => {
    const found = selectDraftSightings(
      source([
        sighting({ workItemId: "a", workItemNumber: 1 }),
        sighting({ workItemId: "b", workItemNumber: 2 }),
      ]),
    );

    expect(found.map((item) => item.workItemId)).toEqual(["b", "a"]);
  });

  test("keeps at most the limit", () => {
    const sightings = Array.from({ length: 5 }, (_, index) =>
      sighting({ workItemId: `audit-${index}`, workItemNumber: index }),
    );

    expect(selectDraftSightings(source(sightings))).toHaveLength(
      AUDIT_PROPOSAL_DRAFT_FINDINGS_MAX,
    );
  });

  test("keeps the heavier finding of an audit", () => {
    const found = selectDraftSightings(
      source([
        sighting({ findingIndex: 0, severity: "minor" }),
        sighting({ findingIndex: 1, severity: "critical" }),
      ]),
    );

    expect(found.map((item) => item.findingIndex)).toEqual([1]);
  });

  test("keeps the earlier finding of an audit when the severities are equal", () => {
    const found = selectDraftSightings(
      source([sighting({ findingIndex: 2 }), sighting({ findingIndex: 1 })]),
    );

    expect(found.map((item) => item.findingIndex)).toEqual([1]);
  });

  test("keeps the first finding when a lighter one follows", () => {
    const found = selectDraftSightings(
      source([
        sighting({ findingIndex: 0, severity: "critical" }),
        sighting({ findingIndex: 1, severity: "minor" }),
      ]),
    );

    expect(found.map((item) => item.findingIndex)).toEqual([0]);
  });
});

// 前に対応した後に始めた作業でも挙がった案。監査の時刻は、後の作業の監査のほうが古い。
const RECURRED = source(
  [
    sighting({ workItemId: "old-work" }),
    sighting({
      workItemId: "new-work",
      workItemNumber: 52,
      startedAt: new Date("2026-12-05T01:00:00.000Z"),
      at: new Date("2026-12-01T01:00:00.000Z"),
    }),
  ],
  {
    treatment: "accepted",
    workItem: {
      id: "fix",
      number: 90,
      status: "done",
      finishedAt: new Date("2026-12-04T01:00:00.000Z"),
      deleted: false,
    },
  },
);

describe("a proposal that came again after its task was done", () => {
  const { description } = auditProposalDraft({
    source: RECURRED,
    findings: selectDraftSightings(RECURRED).map((found) => ({
      sighting: found,
      text: TEXT,
    })),
    fixes: [
      { workItemNumber: 90, pullRequest: "acme/factory#12" },
      { workItemNumber: 60, pullRequest: null },
    ],
  });

  test("shows only the findings of the work that started after it", () => {
    expect(
      selectDraftSightings(RECURRED).map(({ workItemId }) => workItemId),
    ).toEqual(["new-work"]);
  });

  test("counts the audits after it apart", () => {
    expect(description).toContain("- 挙げた監査: 2件（前の対応の後は1件）\n");
  });

  test("names the earlier tasks and their pull requests", () => {
    expect(description).toContain(
      "- 前の対応: AFK-90（acme/factory#12）、AFK-60（PR なし）\n",
    );
  });

  test("asks to read the earlier change and not to add more instructions", () => {
    expect(description).toMatch(
      /はじめに、前の対応で変えたことを読み、[^\n]+\n\n指示の文を増やす直し方は、重ねないでください。/u,
    );
  });

  test("does not ask whether the proposal is already done", () => {
    expect(description).not.toContain("対応済みでないか");
  });
});

describe("SEVERITY_WORDS", () => {
  test.each(
    AUDIT_SEVERITIES.map((severity, index) => [severity, index] as const),
  )("is the word inside the mark of %s", (severity, index) => {
    expect(AUDIT_SEVERITY_MARKS[index]).toBe(`【${SEVERITY_WORDS[severity]}】`);
  });
});

describe("auditProposalDraft", () => {
  test("uses the title of the proposal as the title", () => {
    expect(draftOf([sighting()]).title).toBe("レビューに差分を渡す");
  });

  test("falls back to the number when the title cannot be read", () => {
    const draft = auditProposalDraft({
      source: source([sighting()], { title: "<!-- x -->" }),
      findings: [],
      fixes: [],
    });

    expect(draft.title).toBe("提案 #3");
  });

  test("starts with the sentence that says which proposal it answers", () => {
    expect(draftOf([sighting()]).description).toContain(
      "監査の提案 #3 に対応します。",
    );
  });

  test.each([
    ["with a finding", TEXT],
    ["when no finding could be read", null],
  ])("asks to check first that it is not dealt with yet, %s", (_case, text) => {
    expect(draftOf([sighting()], text).description).toContain(
      "はじめに、今のコードで対応済みでないかを確認してください。",
    );
  });

  test("names the stage that could have prevented the problem", () => {
    expect(draftOf([sighting()]).description).toContain("- 防げた段: レビュー");
  });

  test("names the heaviest severity of all the findings", () => {
    const draft = draftOf([
      sighting({ workItemId: "a", severity: "minor" }),
      sighting({ workItemId: "b", severity: "critical" }),
    ]);

    expect(draft.description).toContain("- 重さ: 重大");
  });

  test("counts the audits that raised the proposal", () => {
    const draft = draftOf([
      sighting({ workItemId: "a" }),
      sighting({ workItemId: "a", findingIndex: 1 }),
      sighting({ workItemId: "b" }),
    ]);

    expect(draft.description).toContain("- 挙げた監査: 2件");
  });

  test("names the audit and the pull request of a finding", () => {
    expect(draftOf([sighting()]).description).toContain(
      "### 監査 AFK-41（acme/web#7）",
    );
  });

  test("names only the audit when the pull request is unknown", () => {
    expect(draftOf([sighting({ pullRequest: null })]).description).toContain(
      "### 監査 AFK-41\n",
    );
  });

  test("quotes the title and the body of a finding", () => {
    expect(draftOf([sighting()]).description).toContain(
      "> 【中】差分が渡っていない\n>\n> 防げた段: レビュー",
    );
  });

  test("keeps the empty lines of a body inside the quote", () => {
    expect(draftOf([sighting()]).description).toContain(
      "> 提案: AFK-3\n>\n> 差分を渡す。",
    );
  });

  test("says that the quoted text was written by an agent", () => {
    expect(draftOf([sighting()]).description).toContain(
      "引用の中は、監査のエージェントが書いた文です。",
    );
  });

  test("says how many findings it shows", () => {
    const draft = draftOf([
      sighting({ workItemId: "a" }),
      sighting({ workItemId: "b" }),
    ]);

    expect(draft.description).toContain("新しい順に2件載せています。");
  });

  test("lists the findings newest first", () => {
    const draft = draftOf([
      sighting({
        workItemId: "a",
        workItemNumber: 10,
        at: new Date("2026-12-01T00:00:00.000Z"),
      }),
      sighting({
        workItemId: "b",
        workItemNumber: 20,
        at: new Date("2026-12-02T00:00:00.000Z"),
      }),
    ]);

    expect(
      draft.description.indexOf("監査 AFK-20") <
        draft.description.indexOf("監査 AFK-10"),
    ).toBe(true);
  });

  test("says that a finding could not be read", () => {
    expect(draftOf([sighting()], null).description).toContain(
      "この指摘の文は、読めませんでした。",
    );
  });

  test("does not quote anything for a finding that could not be read", () => {
    expect(draftOf([sighting()], null).description).not.toContain("> ");
  });

  test("cuts a long body and says so", () => {
    const draft = draftOf([sighting()], {
      title: "T",
      body: "x".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX + 1),
    });

    expect(draft.description).toContain(
      `指摘の本文は長いので、先頭の${AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX}文字だけを載せています。`,
    );
  });

  test("keeps only the start of a long body", () => {
    const draft = draftOf([sighting()], {
      title: "T",
      body: `${"x".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX)}TAIL`,
    });

    expect(draft.description).not.toContain("TAIL");
  });

  test("cuts a long title and says so", () => {
    const draft = draftOf([sighting()], {
      title: "y".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX + 1),
      body: "b",
    });

    expect(draft.description).toContain(
      `指摘の見出しは長いので、先頭の${AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX}文字だけを載せています。`,
    );
  });

  test("puts a title on one line", () => {
    const draft = draftOf([sighting()], { title: "a\nb", body: "c" });

    expect(draft.description).toContain("> a b\n>\n> c");
  });

  test("leaves out a title that is empty", () => {
    const draft = draftOf([sighting()], { title: "", body: "c" });

    expect(draft.description).toContain("### 監査 AFK-41（acme/web#7）\n\n> c");
  });

  test("removes hidden HTML from a finding", () => {
    const draft = draftOf([sighting()], {
      title: "T",
      body: "visible<!-- hidden -->",
    });

    expect(draft.description).not.toContain("hidden -->");
  });

  test("says when a construct of HTML that is not closed cut the text", () => {
    const draft = draftOf([sighting()], { title: "T", body: "a<!-- b" });

    expect(draft.description).toContain(
      "指摘に、閉じていない HTML の構文があったので、そこから後ろを除いています。",
    );
  });

  test("removes invisible characters from a finding", () => {
    const draft = draftOf([sighting()], { title: "T", body: "a\u202Eb" });

    expect(draft.description).toContain("> ab");
  });

  test("quotes a line that looks like a heading of the template", () => {
    const draft = draftOf([sighting()], {
      title: "T",
      body: "## 目的\nline",
    });

    expect(draft.description).toContain("> ## 目的\n> line");
  });

  test("stays within the limit for the worst case", () => {
    const sightings = Array.from({ length: 3 }, (_, index) =>
      sighting({ workItemId: `audit-${index}`, workItemNumber: index }),
    );
    const worst: AuditFindingText = {
      title: "t\n".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX),
      body: "b\n".repeat(AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX),
    };

    expect(draftOf(sightings, worst).description.length).toBeLessThanOrEqual(
      AUDIT_PROPOSAL_DRAFT_MAX,
    );
  });

  test("keeps the limit inside the limit of a work item description", () => {
    expect(AUDIT_PROPOSAL_DRAFT_MAX).toBeLessThanOrEqual(
      DESCRIPTION_MAX_LENGTH,
    );
  });

  test("drops the oldest findings whole when they do not fit, and says so", () => {
    const sightings = Array.from({ length: 3 }, (_, index) =>
      sighting({
        workItemId: `audit-${index}`,
        workItemNumber: index + 1,
        at: new Date(Date.UTC(2026, 11, index + 1)),
      }),
    );
    // 1件ずつは上限に収まるが、3件は収まらない長さ。行ごとの引用の記号が、長さを増やす。
    const long = LONG;

    expect(draftOf(sightings, long).description).toContain(
      "ほか1件は、大きさの上限のために省いています。",
    );
  });

  test("keeps the newest findings when it drops the oldest", () => {
    const sightings = Array.from({ length: 3 }, (_, index) =>
      sighting({
        workItemId: `audit-${index}`,
        workItemNumber: index + 1,
        at: new Date(Date.UTC(2026, 11, index + 1)),
      }),
    );
    const long = LONG;

    expect(draftOf(sightings, long).description).toContain("### 監査 AFK-3");
  });

  test("writes no findings for a proposal that nothing raised", () => {
    const draft = auditProposalDraft({
      source: source([]),
      findings: [],
      fixes: [],
    });

    expect(draft.description).toContain(
      "案を挙げた指摘の文は、載せていません。",
    );
  });

  test("leaves out the severity of a proposal that nothing raised", () => {
    const draft = auditProposalDraft({
      source: source([]),
      findings: [],
      fixes: [],
    });

    expect(draft.description).not.toContain("- 重さ:");
  });
});
