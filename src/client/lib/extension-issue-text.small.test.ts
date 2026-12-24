import { describe, expect, test } from "bun:test";

import { extensionIssueText } from "@/client/lib/extension-issue-text";
import type { TextPart } from "@/client/lib/text-parts";
import type { ExtensionIssue } from "@/shared/api-types";

// 片をつなぎ、名前の片をバッククォートで囲んだ文にする。どの片が名前かも確かめるため。
function text(parts: readonly TextPart[]): string {
  return parts
    .map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

describe("extensionIssueText", () => {
  test.each<[ExtensionIssue["problem"], string]>([
    ["not_json", "`x` を JSON として読めません"],
    ["invalid_shape", "`x` の形が違います"],
    ["invalid_rule", "`x` にエージェントが受け付けない権限の規則があります"],
    ["symlink", "`x` はシンボリックリンクです"],
    ["submodule", "`x` はサブモジュールです"],
    ["unreadable", "`x` を読めません"],
    ["missing_skill_file", "`x` に SKILL.md がありません"],
    ["missing_hooks_file", "`x` に hooks.json がありません"],
    [
      "missing_hook_script",
      "`x` が呼ぶスクリプトを hooks/ の下のファイルとして見つけられません",
    ],
    ["unexpected_entry", "`x` は skill でもサブエージェントでもありません"],
    [
      "unknown_method",
      "`x` は差し替えられる手法のファイルの名前ではありません",
    ],
    ["method_too_long", "`x` は手法のファイルの字数の上限を超えています"],
    ["not_a_folder", "`x` はフォルダではありません"],
    [
      "misspelled_name",
      "`x` は拡張が読む名前と書き方だけ違います（大文字と小文字、ハイフン、アンダースコアなど）",
    ],
    ["reserved_name", "`x` の名前はファクトリーが使うので使えません"],
    [
      "colliding_name",
      "`x` は大文字と小文字だけ違う部品と、同じ名前になります",
    ],
  ])("says what is wrong for %s", (problem, expected) => {
    expect(text(extensionIssueText({ file: "x", problem }))).toBe(expected);
  });

  test("puts the path in a name part", () => {
    expect(
      extensionIssueText({ file: "skills/lint", problem: "symlink" })[0],
    ).toEqual({ text: "skills/lint", code: true });
  });
});
