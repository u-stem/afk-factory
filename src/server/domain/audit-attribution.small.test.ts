import { describe, expect, test } from "bun:test";

import {
  attributionInstructions,
  AUDIT_FIX_TARGETS,
  AUDIT_PREVENTABLE_STAGES,
  AUDIT_STAGE_LINE_LABEL,
  AUDIT_TARGET_LINE_LABEL,
} from "@/server/domain/audit-attribution";

describe("the words of the attribution", () => {
  test("names the stages that could have prevented a problem", () => {
    expect(AUDIT_PREVENTABLE_STAGES).toEqual([
      "登録の前の確かめ",
      "設計",
      "実装",
      "検証",
      "レビュー",
      "修正の実行",
      "PR の本文",
      "人の確認",
      "該当なし",
    ]);
  });

  test("names what to fix", () => {
    expect(AUDIT_FIX_TARGETS).toEqual([
      "ファクトリーの仕組み",
      "プロダクトのコード",
      "両方",
    ]);
  });

  test("names the line of the stage", () => {
    expect(AUDIT_STAGE_LINE_LABEL).toBe("防げた段");
  });

  test("names the line of what to fix", () => {
    expect(AUDIT_TARGET_LINE_LABEL).toBe("直す所");
  });
});

describe("attributionInstructions", () => {
  const lines = attributionInstructions();

  test("asks to write the two lines at the head of the body of a finding", () => {
    expect(lines.slice(0, 4)).toEqual([
      "指摘の本文の先頭に、次の2行を、この形のまま書いてください。",
      "",
      "防げた段: <語を1つ>",
      "直す所: <語を1つ>",
    ]);
  });

  test.each(AUDIT_PREVENTABLE_STAGES)("offers the stage %s", (stage) => {
    expect(lines.some((line) => line.startsWith(`- ${stage}: `))).toBe(true);
  });

  test.each(AUDIT_FIX_TARGETS)("offers the target %s", (target) => {
    expect(lines.some((line) => line.startsWith(`- ${target}: `))).toBe(true);
  });

  test("offers nothing else as a stage or a target", () => {
    expect(lines.filter((line) => line.startsWith("- "))).toHaveLength(
      AUDIT_PREVENTABLE_STAGES.length + AUDIT_FIX_TARGETS.length,
    );
  });

  test("asks to choose one word and to keep it as written", () => {
    expect(lines).toContain(
      "語は、ここに書いたとおりに、書き換えずに書いてください。複数を選ばないでください。",
    );
  });

  test("says that a conclusion of no problem needs no such lines", () => {
    expect(lines).toContain(
      "「問題なし」のときは、指摘がないので、この2行は要りません。",
    );
  });
});
