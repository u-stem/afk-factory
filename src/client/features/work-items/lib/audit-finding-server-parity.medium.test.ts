// 画面が指摘を読む決まり(`productFindingOf`)と、サーバーが監査の指摘を書かせて読む決まりが、食い違わないことを確かめる。
import { describe, expect, test } from "bun:test";

import {
  defectTextOf,
  productFindingOf,
} from "@/client/features/work-items/lib/audit-finding-defect";
import {
  AUDIT_FIX_TARGETS,
  AUDIT_PREVENTABLE_STAGES,
  readAuditFindings,
} from "@/server/domain/audit-attribution";
import { AUDIT_SEVERITY_MARKS } from "@/server/domain/audit-verdict";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";
import { stripHiddenHtml } from "@/server/domain/untrusted-text";
import { TITLE_MAX_LENGTH } from "@/server/domain/work-item";

const PRODUCT = "プロダクトのコード";
const FACTORY = "ファクトリーの仕組み";

function finding(
  options: {
    mark?: string;
    stage?: string;
    target?: string;
    proposal?: string;
    aspect?: string;
  } = {},
) {
  return {
    title: `${options.mark ?? "【中】"}境界が抜けている`,
    body: [
      `防げた段: ${options.stage ?? "レビュー"}`,
      `直す所: ${options.target ?? PRODUCT}`,
      `提案: ${options.proposal ?? "なし"}`,
      ...(options.aspect === undefined ? [] : [`観点: ${options.aspect}`]),
      "",
      "本文",
    ].join("\n"),
    references: [],
  };
}

function unreadableByServer(sample: ReturnType<typeof finding>): boolean {
  return readAuditFindings([sample], new Set([1])).unreadable === 1;
}

describe("productFindingOf and the words of the server", () => {
  test.each(AUDIT_SEVERITY_MARKS)("reads the severity mark %s", (mark) => {
    expect(productFindingOf(finding({ mark }))?.heading).toBe(
      "境界が抜けている",
    );
  });

  test.each(AUDIT_PREVENTABLE_STAGES)("reads the stage %s", (stage) => {
    expect(productFindingOf(finding({ stage }))).toBeDefined();
  });

  test.each([...REVIEW_ASPECTS, "なし", "speed", ""])(
    "takes the line of the aspect %s out of the body",
    (aspect) => {
      expect(productFindingOf(finding({ aspect }))?.body).toBe("本文");
    },
  );

  test("reads a finding from before the aspects", () => {
    expect(productFindingOf(finding())?.body).toBe("本文");
  });

  test("reads the word of the proposal in older reports as the server does", () => {
    const sample = {
      title: "【中】境界が抜けている",
      body: `防げた段: レビュー\n直す所: ${PRODUCT}\n改善案: なし\n観点: impact\n\n本文`,
      references: [],
    };

    expect([
      productFindingOf(sample)?.body,
      unreadableByServer(sample),
    ]).toEqual(["本文", false]);
  });

  test("reads the lines in another order as the server does", () => {
    const sample = {
      title: "【中】境界が抜けている",
      body: `観点: impact\n提案: なし\n直す所: ${PRODUCT}\n防げた段: レビュー\n\n本文`,
      references: [],
    };

    expect([
      productFindingOf(sample)?.body,
      unreadableByServer(sample),
    ]).toEqual(["本文", false]);
  });

  test.each(AUDIT_FIX_TARGETS)(
    "takes the target %s unless it is the factory alone",
    (target) => {
      expect(productFindingOf(finding({ target })) !== undefined).toBe(
        target !== FACTORY,
      );
    },
  );

  test.each([
    "なし",
    "なし。",
    "なし(プロダクトだけ)",
    "なしで",
    "#1",
    "＃１",
    "#1、#2",
    "#1番",
    "新規: レビューに差分を渡す",
    "新規：レビューに差分を渡す",
    "新規:",
    "新規 レビューに差分を渡す",
    "あとで",
    "",
  ])("reads the proposal %s as the server does", (proposal) => {
    const sample = finding({ proposal });

    expect(productFindingOf(sample) === undefined).toBe(
      unreadableByServer(sample),
    );
  });

  test("cuts a long title to the limit of the server", () => {
    const read = productFindingOf({
      ...finding(),
      title: `【中】${"あ".repeat(TITLE_MAX_LENGTH + 1)}`,
    });
    if (read === undefined) throw new Error("The finding was not read");

    expect(defectTextOf(1, 1, read).title).toHaveLength(TITLE_MAX_LENGTH);
  });

  test.each([
    "a<!-- x -->b",
    "a<!-->b",
    "a<!--->b",
    "a<? x ?>b",
    "a<![CDATA[ x ]]>b",
    "a<!DOCTYPE html>b",
    "a<!-- x",
    "a<? x",
    "a<![CDATA[ x",
    "a<!DOCTYPE x",
  ])("hides %s as the server does", (text) => {
    const read = productFindingOf({
      ...finding(),
      body: `${finding().body.replace("本文", text)}`,
    });

    expect(read?.body).toBe(stripHiddenHtml(text).text);
  });
});
