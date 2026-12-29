import { describe, expect, test } from "bun:test";

import type { WorkItemKind } from "@/shared/api-types";
import {
  descriptionTemplate,
  finishDescription,
  isBlankDescription,
  usesTemplate,
  withTemplate,
} from "@/shared/description-template";
import { WORK_ITEM_KINDS } from "@/shared/work-item-labels";

const TEMPLATE_LINES = [
  "## 目的",
  "<!-- 何を、なぜ変えるか。 -->",
  "",
  "## 受け入れ条件",
  "<!-- できたと言える条件を確認できる形で1つずつ。 -->",
  "",
  "## 手がかり",
  "<!-- 関係するファイル、手本にするコード、参考のリンク。 -->",
  "",
  "## 変えないこと",
  "<!-- 触れない範囲、使わないもの、保つ動き、量や速さ、扱う情報の制限。 -->",
];

// テンプレートの最初の節だけを、目的の本文に差し替えた説明を作る。
function withPurpose(body: string): string {
  return ["## 目的", body, "", ...TEMPLATE_LINES.slice(3)].join("\n");
}

describe("descriptionTemplate", () => {
  test.each<[string, WorkItemKind]>([
    ["feature", "feature"],
    ["chore", "chore"],
  ])("gives the purpose template (%s)", (_case, kind) => {
    expect(descriptionTemplate(kind)).toBe(TEMPLATE_LINES.join("\n"));
  });

  test("gives the setup template, which has three sections with their own hints", () => {
    expect(descriptionTemplate("setup")).toBe(
      [
        "## 目的",
        "<!-- 何のためにこのリポジトリを使えるようにするか。 -->",
        "",
        "## 受け入れ条件",
        "<!-- 実行したい検証があれば書く。 -->",
        "",
        "## 変えないこと",
        "<!-- 使ってほしくないコマンドや、触れてほしくない場所。 -->",
      ].join("\n"),
    );
  });

  test("gives the investigation template, which asks what to know and why", () => {
    expect(descriptionTemplate("investigation")).toBe(
      [
        "## 知りたいこと",
        "<!-- 調べて答えを出したいこと。 -->",
        "",
        "## 背景",
        "<!-- 調べる理由、これまでに分かっていること、手がかり。 -->",
      ].join("\n"),
    );
  });

  test("replaces only the first section for a bug", () => {
    expect(descriptionTemplate("bug")).toBe(
      [
        "## 起きていること",
        "<!-- 再現の手順、今の動き、期待する動き。 -->",
        ...TEMPLATE_LINES.slice(2),
      ].join("\n"),
    );
  });

  test.each(WORK_ITEM_KINDS)(
    "has no trailing whitespace or newline (%s)",
    (kind) => {
      const template = descriptionTemplate(kind);

      expect(template).toBe(template.trimEnd());
    },
  );

  test.each(WORK_ITEM_KINDS)("uses only LF line endings (%s)", (kind) => {
    expect(descriptionTemplate(kind)).not.toContain("\r");
  });
});

describe("finishDescription", () => {
  test.each(WORK_ITEM_KINDS)("empties an untouched template (%s)", (kind) => {
    expect(finishDescription(descriptionTemplate(kind))).toBe("");
  });

  test("keeps what was written in a section of the setup template", () => {
    const text = descriptionTemplate("setup").replace(
      "<!-- 実行したい検証があれば書く。 -->",
      "bun test を流す",
    );

    expect(finishDescription(text)).toBe("## 受け入れ条件\nbun test を流す");
  });

  test("keeps an empty text empty", () => {
    expect(finishDescription("")).toBe("");
  });

  test("empties an untouched template saved with CRLF line endings", () => {
    const saved = descriptionTemplate("feature").replaceAll("\n", "\r\n");

    expect(finishDescription(`${saved}\r\n`)).toBe("");
  });

  test("empties an untouched template whose trailing whitespace was stripped", () => {
    const stripped = `${descriptionTemplate("feature")}\n\n\n`;

    expect(finishDescription(stripped)).toBe("");
  });

  test("empties a text of blank lines only", () => {
    expect(finishDescription("  \n\n\t\n")).toBe("");
  });

  test("keeps only the section that got a body", () => {
    expect(finishDescription(withPurpose("ログインを直す"))).toBe(
      "## 目的\nログインを直す",
    );
  });

  test("keeps the heading of a filled section and drops its hint", () => {
    const text = [
      "## 目的",
      "<!-- 何を、なぜ変えるか。 -->",
      "ログインを直す",
    ].join("\n");

    expect(finishDescription(text)).toBe("## 目的\nログインを直す");
  });

  test("keeps the blank line between a heading and its body", () => {
    expect(finishDescription("## 目的\n\nログインを直す")).toBe(
      "## 目的\n\nログインを直す",
    );
  });

  test("keeps a section the user added right after an empty section", () => {
    const text = [
      "## 目的",
      "a",
      "",
      "## 変えないこと",
      "<!-- 触れない範囲、使わないもの、保つ動き、量や速さ、扱う情報の制限。 -->",
      "",
      "## 補足",
      "メモ",
    ].join("\n");

    expect(finishDescription(text)).toBe("## 目的\na\n\n## 補足\nメモ");
  });

  test("drops an empty section that sits between filled sections", () => {
    const text = [
      "## 目的",
      "a",
      "",
      "## 受け入れ条件",
      "<!-- できたと言える条件を確認できる形で1つずつ。 -->",
      "",
      "## 手がかり",
      "b",
    ].join("\n");

    expect(finishDescription(text)).toBe("## 目的\na\n\n## 手がかり\nb");
  });

  test("keeps a section whose body is made of a deeper heading", () => {
    expect(finishDescription("## 目的\n### 細目\nc")).toBe(
      "## 目的\n### 細目\nc",
    );
  });

  test("keeps a description that is not based on the template unchanged", () => {
    const text = "# 仕様\n\nログインを直す。\n\n<!-- 自分のメモ -->";

    expect(finishDescription(text)).toBe(text);
  });

  test("keeps hint-like comments that are not official", () => {
    expect(finishDescription("## 目的\n<!-- 別の案内 -->")).toBe(
      "## 目的\n<!-- 別の案内 -->",
    );
  });

  test("keeps the line endings of the lines the user wrote", () => {
    expect(finishDescription("## 目的\r\nログインを直す\r\n")).toBe(
      "## 目的\r\nログインを直す",
    );
  });

  test("drops the leading blank lines and the trailing whitespace", () => {
    expect(finishDescription("\n\n  \nログインを直す  \n\n")).toBe(
      "ログインを直す",
    );
  });

  test("keeps the indentation of the first written line", () => {
    expect(finishDescription("\n    code")).toBe("    code");
  });
});

describe("isBlankDescription", () => {
  test.each<[string, string, boolean]>([
    ["empty", "", true],
    ["whitespace", " \n", true],
    ["untouched template", descriptionTemplate("bug"), true],
    ["written section", withPurpose("a"), false],
    ["free text", "a", false],
  ])("judges whether nothing is written (%s)", (_case, text, expected) => {
    expect(isBlankDescription(text)).toBe(expected);
  });
});

describe("withTemplate", () => {
  test.each<[string, string]>([
    ["nothing", ""],
    ["blank lines", " \n"],
  ])("starts from the template when there is %s", (_case, text) => {
    expect(withTemplate("feature", text)).toBe(TEMPLATE_LINES.join("\n"));
  });

  test("moves the written text under the first heading", () => {
    expect(withTemplate("feature", "ログインを直す。\n\n")).toBe(
      withPurpose("ログインを直す。"),
    );
  });
});

describe("usesTemplate", () => {
  test.each<[string, string, boolean]>([
    ["the template", descriptionTemplate("bug"), true],
    ["one of its headings", "前の文\n## 手がかり \na", true],
    ["other headings", "## 仕様\na", false],
    ["no heading", "目的を書く", false],
  ])("tells whether the text has %s", (_case, text, expected) => {
    expect(usesTemplate(text)).toBe(expected);
  });
});
