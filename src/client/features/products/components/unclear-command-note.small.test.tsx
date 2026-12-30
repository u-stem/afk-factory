import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { UnclearCommandNote } from "@/client/features/products/components/unclear-command-note";

// 文節の区切りの印を除いて、読む人に見える文だけを返す。
function textOf(
  command: string,
  setting: { readonly enabled: boolean } | null,
): string {
  return renderToStaticMarkup(
    <UnclearCommandNote command={command} setting={setting} />,
  ).replaceAll(/<[^>]*>|\u{200b}/gu, "");
}

describe("UnclearCommandNote", () => {
  test.each([
    [null, "承認せずに設定ファイルを"],
    [{ enabled: true }, "点検を無効にして、設定ファイルを"],
    [{ enabled: false }, "点検を有効にせずに、設定ファイルを"],
  ])("tells what can be done when the setting is %p", (setting, advice) => {
    expect(textOf("bun\u{200b} audit", setting)).toBe(
      `見えない文字を符号で表示しています。心当たりがなければ、${advice}確認してください。`,
    );
  });

  test("says nothing about an ordinary command", () => {
    expect(textOf("bun audit", { enabled: true })).toBe("");
  });
});
