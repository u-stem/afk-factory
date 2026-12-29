import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { formerWordsIn } from "./screen-words";

// 画面と GitHub に出す文に、前の言い方が残っていないことを確かめる。
// 言い方の表は screen-words.ts に、言葉の選び方は docs/development/writing.md の「画面の文言」にある。
// 検査の決まりと限界は docs/development/testing.md の「画面の文の言葉」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

// 失敗したときに、直し方を示す。
const HOW_TO_FIX =
  "Write the word after the arrow. The words are in tools/doc-check/screen-words.ts, and the basis is in docs/development/writing.md (画面の文言). A name of the glossary or another meaning goes to TEXT_ALLOWLIST with a reason.";

// 文を出す所。`src/cli` は、`afkctl` だけが出す文に前の言い方が多く残るので、まだ読まない。
// 読まない間は、画面と `afkctl` で同じことを言う文は `src/shared` にあるので、そちらで当たる。
// 消してよい条件: `src/cli` の文を直したとき。`src/**/*.{ts,tsx}` にまとめる。
const SOURCES = [
  "src/client/**/*.{ts,tsx}",
  "src/shared/**/*.{ts,tsx}",
  "src/server/**/*.{ts,tsx}",
];

// 読まないファイル。人に見せる文を持たないものだけである。理由を添える。
const ALLOWLIST: readonly {
  readonly pattern: RegExp;
  readonly reason: string;
}[] = [
  {
    pattern: /\.test\.tsx?$|\.test-support\.tsx?$|\.cases\.ts$/,
    reason: "a test holds sample texts of agents and people",
  },
  {
    pattern: /^src\/server\/.*prompts?\.ts$/,
    reason: "the text is given only to an agent",
  },
  {
    pattern:
      /^src\/server\/domain\/(?:audit-attribution|audit-review-findings|dependency-update-facts|design-sections|merged-audit)\.ts$/,
    reason:
      "the text is a part of a prompt, kept in the domain because it is built from the values there",
  },
];

// 1か所だけ許す文。ファイルと、文字列の全部で指す。理由を1つずつ添える。
const TEXT_ALLOWLIST: readonly {
  readonly file: string;
  readonly text: string;
  readonly reason: string;
}[] = [
  {
    file: "src/shared/launch-label.ts",
    text: "本文の確かめ",
    reason: "a name in the glossary",
  },
  {
    file: "src/shared/metrics-text.ts",
    text: "着手の前の確かめ",
    reason: "a name in the glossary",
  },
  {
    file: "src/server/application/assistant-status.ts",
    text: "- 人の出番として知らせていること（PR の確認待ちは、ここになくても人の出番である）",
    reason: "a term of the glossary, in the facts that the assistant reads",
  },
  {
    file: "src/server/domain/pr-omissions.ts",
    text: "## 頼まれた範囲で入れなかったこと",
    reason: "reads the body that an earlier version wrote",
  },
  {
    file: "src/server/domain/pr-omissions.ts",
    text: "エージェントの答えから読めなかったため、確かめられていません。",
    reason: "reads the body that an earlier version wrote",
  },
  {
    file: "src/server/domain/setup-pr.ts",
    text: "本文は、足したものを、短く書きます。",
    reason: "an instruction to an agent, the same sentence as in the skill",
  },
];

const files = SOURCES.flatMap((pattern) =>
  Array.from(new Bun.Glob(pattern).scanSync({ cwd: REPO_ROOT })),
)
  .filter((file) => !ALLOWLIST.some(({ pattern }) => pattern.test(file)))
  .sort();

const uses = (
  await Promise.all(
    files.map(async (file) =>
      formerWordsIn(
        await Bun.file(join(REPO_ROOT, file)).text(),
        file.endsWith(".tsx") ? "tsx" : "ts",
      ).map((use) => ({ file, ...use })),
    ),
  )
).flat();

const isAllowed = (use: { readonly file: string; readonly text: string }) =>
  TEXT_ALLOWLIST.some(
    ({ file, text }) => file === use.file && text === use.text,
  );

describe("the texts of the screen and of GitHub", () => {
  test("do not use the former words", () => {
    expect(
      uses
        .filter((use) => !isAllowed(use))
        .map(
          ({ file, word, instead, text }) =>
            `${file} 「${text}」 ${word} → ${instead}`,
        ),
      HOW_TO_FIX,
    ).toEqual([]);
  });

  test.each(TEXT_ALLOWLIST.map(({ file, text }) => [text, file]))(
    "still have 「%s」, which is allowed in %s",
    (text, file) => {
      expect(uses.some((use) => use.file === file && use.text === text)).toBe(
        true,
      );
    },
  );
});
