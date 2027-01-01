import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { auditProposals, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import {
  renderAuditProposalEvidence,
  renderAuditProposals,
} from "@/cli/render/audit-proposals";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function render(env: RenderEnv = PLAIN): string[] {
  return renderAuditProposals(toSafe(auditProposals()), env);
}

function evidence(index: number, env: RenderEnv = PLAIN): string[] {
  const proposal = auditProposals().proposals[index];
  if (proposal === undefined) throw new Error("no such proposal in the sample");
  return renderAuditProposalEvidence(toSafe(proposal), env);
}

describe("renderAuditProposals", () => {
  test("starts with the number of the audits of the period", () => {
    expect(render()[0]).toBe("監査5件（問題なし2件、指摘あり3件）");
  });

  test("adds the number of findings that could not be read to the first line", () => {
    const report = auditProposals();

    expect(
      renderAuditProposals(
        toSafe({ ...report, audits: { ...report.audits, unreadable: 2 } }),
        PLAIN,
      )[0],
    ).toBe("監査5件（問題なし2件、指摘あり3件）、読めなかった指摘2件");
  });

  test("adds it to the first line when there is no proposal too", () => {
    const report = auditProposals({ proposals: [] });

    expect(
      renderAuditProposals(
        toSafe({ ...report, audits: { ...report.audits, unreadable: 1 } }),
        PLAIN,
      )[0],
    ).toContain("、読めなかった指摘1件");
  });

  test("says nothing about unreadable findings when there is none", () => {
    expect(render()[0]).not.toContain("読めなかった");
  });

  test("lists a proposal on a row with its number, count, weight, stage, title, last time and state", () => {
    expect(render().slice(2)).toEqual([
      "番号  回数  重さ  防げた段  題                                最後           状態",
      "  #3     3  中    レビュー  レビューに差分を渡す              12月3日 10:00  タスクの候補",
      "  #5     1  重大  検証      テストの期待値を書き換えさせない  12月2日 10:00  タスクにした",
    ]);
  });

  test("keeps the order that the server gave", () => {
    expect(
      render()
        .slice(3)
        .map((line) => line.trim().split(" ")[0]),
    ).toEqual(["#3", "#5"]);
  });

  test("wraps the title under itself when the width is short", () => {
    expect(render({ ...PLAIN, width: 82 }).slice(2)).toEqual([
      "番号  回数  重さ  防げた段  題                         最後           状態",
      "  #3     3  中    レビュー  レビューに差分を渡す       12月3日 10:00  タスクの候補",
      "  #5     1  重大  検証      テストの期待値を書き換え   12月2日 10:00  タスクにした",
      "                            させない",
    ]);
  });

  test("folds the last time and the state under the title when the width is shorter", () => {
    expect(render({ ...PLAIN, width: 50 }).slice(2)).toEqual([
      "番号  回数  重さ  防げた段  題",
      "      最後           状態",
      "  #3     3  中    レビュー  レビューに差分を渡す",
      "      12月3日 10:00  タスクの候補",
      "  #5     1  重大  検証      テストの期待値を書き換",
      "                            えさせない",
      "      12月2日 10:00  タスクにした",
    ]);
  });

  test("never cuts the title", () => {
    expect(render({ ...PLAIN, width: 50 }).join("")).not.toContain("…");
  });

  test.each([
    ["candidate", "! タスクの候補"],
    ["linked", "› タスクにした"],
    ["once", "- 1回だけ"],
    ["dismissed", "- 見送った"],
  ] as const)(
    "puts a mark before the state %s on a terminal",
    (state, text) => {
      const report = auditProposals();
      const [first] = report.proposals;
      const lines = renderAuditProposals(
        toSafe({
          ...report,
          proposals: first === undefined ? [] : [{ ...first, state }],
        }),
        { ...PLAIN, style: createStyle(false, true) },
      );

      expect(lines.at(-1)).toEndWith(text);
    },
  );

  test("makes the title bold and dims the number, the stage and the last time when colors are on", () => {
    const lines = render({ ...PLAIN, style: createStyle(true) });

    expect(lines[3]).toBe(
      "  \u001b[2m#3\u001b[22m     3  中    \u001b[2mレビュー\u001b[22m  \u001b[1mレビューに差分を渡す\u001b[22m              \u001b[2m12月3日 10:00\u001b[22m  \u001b[33m!\u001b[39m タスクの候補",
    );
  });

  test("says that the period has no proposal, after the number of the audits", () => {
    expect(
      renderAuditProposals(toSafe(auditProposals({ proposals: [] })), PLAIN),
    ).toEqual([
      "監査5件（問題なし2件、指摘あり3件）",
      "この期間に、監査が挙げた提案はありません。",
    ]);
  });

  test("says that the period has no audit", () => {
    expect(
      renderAuditProposals(
        toSafe(
          auditProposals({
            audits: { total: 0, clean: 0, found: 0, unreadable: 0 },
            proposals: [],
          }),
        ),
        PLAIN,
      ),
    ).toEqual([
      "監査0件（問題なし0件、指摘あり0件）",
      "この期間に、監査はありません。",
    ]);
  });

  test("does not put the text of the server into the lines as a control character", () => {
    const report = auditProposals();
    const lines = renderAuditProposals(
      toSafe({
        ...report,
        proposals: report.proposals.map((proposal) => ({
          ...proposal,
          title: "a\u001b[31mb",
        })),
      }),
      PLAIN,
    );

    expect(lines.join("\n")).not.toContain("\u001b");
  });
});

describe("renderAuditProposalEvidence", () => {
  test("names the proposal, then its stage, its state and its count", () => {
    expect(evidence(0).slice(0, 2)).toEqual([
      "#3  レビューに差分を渡す",
      "防げた段: レビュー　状態: タスクの候補　3回（12月1日 10:00 から 12月3日 10:00）",
    ]);
  });

  test("lists the audits that raised it with the pull request, the weight and the target", () => {
    expect(evidence(0).slice(3)).toEqual([
      "監査 AFK-41  acme/web#7  中    ファクトリーの仕組み  12月3日 10:00",
      "監査 AFK-38  —           軽微  両方                  12月1日 10:00",
    ]);
  });

  test("names the work item that was added from the proposal, with its status", () => {
    expect(evidence(1)[2]).toBe("タスク: AFK-93 着手待ち");
  });

  test("says on the line of the work item that the proposal came again after it was done", () => {
    const proposal = auditProposals().proposals[1];
    if (proposal === undefined) throw new Error("no such proposal");
    const lines = renderAuditProposalEvidence(
      toSafe({ ...proposal, recurrences: 2 }),
      PLAIN,
    );

    expect(lines[2]).toBe("タスク: AFK-93 着手待ち　修正後に2回");
  });

  test("leaves out the line of the work item when none was added", () => {
    expect(evidence(0)[2]).toBe("");
  });

  test("says that a proposal became a task", () => {
    expect(evidence(1)[1]).toContain("状態: タスクにした");
  });

  test.each([
    ["dismissed", "見送った"],
    ["once", "1回だけ"],
  ] as const)("says %s as %s", (state, label) => {
    const proposal = auditProposals().proposals[0];
    if (proposal === undefined) throw new Error("no sample");

    expect(
      renderAuditProposalEvidence(toSafe({ ...proposal, state }), PLAIN)[1],
    ).toContain(`状態: ${label}`);
  });

  test("makes a title that has a line break one line", () => {
    const proposal = auditProposals().proposals[0];
    if (proposal === undefined) throw new Error("no sample");

    expect(
      renderAuditProposalEvidence(
        toSafe({ ...proposal, title: "a\nb" }),
        PLAIN,
      )[0],
    ).toBe("#3  a b");
  });

  test("wraps the name and the facts of the proposal under themselves when the width is short", () => {
    const lines = evidence(0, { ...PLAIN, width: 24 });

    expect(lines.slice(0, 4).every((line) => displayWidth(line) <= 24)).toBe(
      true,
    );
  });

  test("makes the name of the proposal bold when colors are on", () => {
    expect(evidence(0, { ...PLAIN, style: createStyle(true) })[0]).toStartWith(
      "\u001b[1m#3",
    );
  });
});
