import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { auditProposals, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import {
  noAuditProposalsText,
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
    expect(render()[0]).toBe("監査 5 件（問題なし 2 件、指摘あり 3 件）");
  });

  test("adds the number of findings that could not be read to the first line", () => {
    const report = auditProposals();

    expect(
      renderAuditProposals(
        toSafe({ ...report, audits: { ...report.audits, unreadable: 2 } }),
        PLAIN,
      )[0],
    ).toBe("監査 5 件（問題なし 2 件、指摘あり 3 件）、読めなかった指摘 2 件");
  });

  test("adds it to the first line when there is no proposal too", () => {
    const report = auditProposals({ proposals: [] });

    expect(
      renderAuditProposals(
        toSafe({ ...report, audits: { ...report.audits, unreadable: 1 } }),
        PLAIN,
      )[0],
    ).toContain("、読めなかった指摘 1 件");
  });

  test("says nothing about unreadable findings when there is none", () => {
    expect(render()[0]).not.toContain("読めなかった");
  });

  test("lists a proposal on a row with its number, count, weight, stage, title and last time", () => {
    expect(render().slice(2)).toEqual([
      "番号  回数  重さ  防げた段  題                                最後",
      "  #3     3  中    レビュー  レビューに差分を渡す              12月3日 10:00",
      "  #5     1  重大  検証      テストの期待値を書き換えさせない  12月2日 10:00",
    ]);
  });

  test("keeps the order that the server gave", () => {
    expect(
      render()
        .slice(3)
        .map((line) => line.trim().split(" ")[0]),
    ).toEqual(["#3", "#5"]);
  });

  test("cuts the title to the width of the terminal", () => {
    expect(render({ ...PLAIN, width: 50 })[3]).toContain("…");
  });

  test("says that the period has no proposal, after the number of the audits", () => {
    expect(
      renderAuditProposals(toSafe(auditProposals({ proposals: [] })), PLAIN),
    ).toEqual([
      "監査 5 件（問題なし 2 件、指摘あり 3 件）",
      "この期間に、監査が挙げた改善の案はありません。",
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
      "監査 0 件（問題なし 0 件、指摘あり 0 件）",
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

describe("noAuditProposalsText", () => {
  test("names the period without an audit", () => {
    expect(
      noAuditProposalsText(
        toSafe(
          auditProposals({
            audits: { total: 0, clean: 0, found: 0, unreadable: 0 },
          }),
        ),
      ),
    ).toBe("この期間に、監査はありません。");
  });
});

describe("renderAuditProposalEvidence", () => {
  test("names the proposal, then its stage, its treatment and its count", () => {
    expect(evidence(0).slice(0, 2)).toEqual([
      "#3  レビューに差分を渡す",
      "防げた段: レビュー　扱い: 未決　3 回（12月1日 10:00 から 12月3日 10:00）",
    ]);
  });

  test("lists the audits that raised it with the pull request, the weight and the target", () => {
    expect(evidence(0).slice(3)).toEqual([
      "監査 #41  acme/web#7  中    ファクトリーの仕組み  12月3日 10:00",
      "監査 #38  —           軽微  両方                  12月1日 10:00",
    ]);
  });

  test("says the treatment that a person chose", () => {
    expect(evidence(1)[1]).toContain("扱い: 対応する");
  });

  test.each([
    ["dismissed", "見送る"],
    ["open", "未決"],
  ] as const)("says %s as %s", (treatment, label) => {
    const proposal = auditProposals().proposals[0];
    if (proposal === undefined) throw new Error("no sample");

    expect(
      renderAuditProposalEvidence(toSafe({ ...proposal, treatment }), PLAIN)[1],
    ).toContain(`扱い: ${label}`);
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
});
