import { describe, expect, test } from "bun:test";

import type { ApiFieldError } from "@/shared/api-types";
import { describeFieldError } from "@/shared/field-error-text";

describe("describeFieldError", () => {
  test.each<[string, ApiFieldError, string]>([
    ["required", { field: "title", code: "required" }, "入力してください。"],
    [
      "too_long",
      { field: "title", code: "too_long", max: 200 },
      "200文字以内で入力してください。",
    ],
    [
      "invalid_value",
      { field: "kind", code: "invalid_value" },
      "選択肢から選んでください。",
    ],
    [
      "deleted product",
      { field: "productId", code: "invalid_value" },
      "選んだプロダクトは削除されました。選び直してください。",
    ],
    [
      "repository not in the product",
      { field: "repository", code: "invalid_value" },
      "このリポジトリは選べません。選び直してください。",
    ],
    [
      "cause that cannot be chosen",
      { field: "causedBy", code: "invalid_value" },
      "原因に選べません。不具合のタスクに、削除していない機能、不具合、改善のタスクだけを関連付けられます。",
    ],
    [
      "start time that is past or too far ahead",
      { field: "startAfter", code: "invalid_value" },
      "今より後で、366日以内の日時にしてください。",
    ],
    [
      "locked start time",
      { field: "startAfter", code: "locked" },
      "変えられるのは、着手待ちと保留の間だけです。",
    ],
    [
      "locked choice to keep a recording",
      { field: "recording", code: "locked" },
      "変えられるのは、着手待ちと保留の間だけです。",
    ],
    [
      "pattern that the kind cannot choose",
      { field: "pattern", code: "invalid_value" },
      "この種別では選べません。",
    ],
    [
      "Docker for a kind that is not the setup",
      { field: "docker", code: "invalid_value" },
      "「初期設定」のタスクだけで選べます。",
    ],
    [
      "audit proposal that does not exist",
      { field: "auditProposal", code: "invalid_value" },
      "元にする提案が見つかりません。",
    ],
    [
      "locked pattern",
      { field: "pattern", code: "locked" },
      "着手した後は、変えられません。",
    ],
    [
      "item that the factory cannot choose the pattern for",
      { field: "returnPatternToFactory", code: "invalid_value" },
      "ファクトリーに選ばせられるのは、画面、CLI、MCP、GitHub の Issue、点検から追加した、機能、不具合、改善のタスクだけです。設計から分けたサブタスクは、選ばせられません。",
    ],
    [
      "a pattern chosen together with the return to the factory",
      { field: "patternChosenBy", code: "invalid_value" },
      "パターンを選ぶことと、ファクトリーに任せることは、同時にできません。",
    ],
    [
      "locked return of the pattern",
      { field: "returnPatternToFactory", code: "locked" },
      "着手した後は、変えられません。",
    ],
    [
      "locked",
      { field: "repository", code: "locked" },
      "進行中、一時停止、入力待ち、確認待ちの間と、調査の結果が出た後は変えられません。",
    ],
    [
      "locked kind",
      { field: "kind", code: "locked" },
      "初期設定と調査の種別はあとから変えられません。",
    ],
    [
      "locked cause",
      { field: "causedBy", code: "locked" },
      "原因のタスクを外してから、種別を変えてください。",
    ],
    [
      "locked title",
      { field: "title", code: "locked" },
      "調査は結果が出た後（確認待ちと完了）は、タイトルと説明を変えられません。",
    ],
    [
      "locked description",
      { field: "description", code: "locked" },
      "調査は結果が出た後（確認待ちと完了）は、タイトルと説明を変えられません。",
    ],
    [
      "out_of_range",
      { field: "title", code: "out_of_range", min: 1, max: 2, integer: true },
      "入力の形式が正しくありません。",
    ],
    [
      "invalid_type",
      { field: "", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("builds a sentence from the code (%s)", (_case, error, message) => {
    expect(describeFieldError(error)).toBe(message);
  });
});
