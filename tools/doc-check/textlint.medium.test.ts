import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createLinter, loadTextlintrc } from "textlint";
import { z } from "zod";

// 文書の書き方が、textlint の決まりに合っているかを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ と templates/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりの根拠は docs/development/writing.md にある。値は .textlintrc.json と prh.yml にある。
// 検査の決まりと限界は docs/development/testing.md の「文書の書き方」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

// 設定のファイル。だ・である調の文書用と、です・ます調の文書用。
const DEARU_CONFIG = ".textlintrc.json";
const DESUMASU_CONFIG = ".textlintrc.desumasu.json";

// です・ます調で書く文書。README.md と docs/guide/ と docs/reference/ の下と、templates/ の下(利用者が写して読む README)。ほかは、だ・である調で書く。
function isDesumasu(file: string): boolean {
  return (
    file === "README.md" ||
    file.startsWith("docs/guide/") ||
    file.startsWith("docs/reference/") ||
    file.startsWith("templates/")
  );
}

// 失敗したときに、決まりの根拠と、設定の場所を示す。
const HOW_TO_FIX =
  "Fix the wording. The basis is in docs/development/writing.md, and the rules are in .textlintrc.json, prh.yml and prh-notation.yml.";

// 文書1つの検査の制限時間(ミリ秒)。既定の上限(docs/development/testing.md の「テスト1本の時間の上限」)に任せず、ここで決める。
// 直に流す `bun test` の既定の5秒では、長い文書が足りないことがあるため。
// 5500行ほどの `docs/factory/pipeline.md` は、ほかのテストと並んで流れる CI で、5秒を超える。
// 検査は文書の長さに比例して遅くなるので、文書が育つ余地を見て、大きく取る。
const DOCUMENT_TIMEOUT_MS = 30_000;

const documents = [
  "CLAUDE.md",
  "README.md",
  ...Array.from(new Bun.Glob("docs/**/*.md").scanSync({ cwd: REPO_ROOT })),
  ...Array.from(new Bun.Glob("templates/**/*.md").scanSync({ cwd: REPO_ROOT })),
]
  .filter((file) => !file.startsWith(WORKING_DOCS))
  .sort();

const texts = new Map(
  await Promise.all(
    documents.map(
      async (file) =>
        [file, await Bun.file(join(REPO_ROOT, file)).text()] as const,
    ),
  ),
);

function createLinterFor(config: string) {
  return loadTextlintrc({ configFilePath: join(REPO_ROOT, config) }).then(
    (descriptor) => createLinter({ descriptor }),
  );
}

const dearuLinter = await createLinterFor(DEARU_CONFIG);
const desumasuLinter = await createLinterFor(DESUMASU_CONFIG);

describe("the documents", () => {
  test.each(documents.map((file) => [file]))(
    "%s follows the writing rules",
    async (file) => {
      const linter = isDesumasu(file) ? desumasuLinter : dearuLinter;
      const result = await linter.lintText(
        texts.get(file) ?? "",
        join(REPO_ROOT, file),
      );
      const findings = result.messages.map(
        ({ line, column, ruleId, message }) =>
          `${file}:${line}:${column} ${ruleId} ${message.split("\n")[0]}`,
      );

      expect(findings, HOW_TO_FIX).toEqual([]);
    },
    DOCUMENT_TIMEOUT_MS,
  );
});

// 文体ごとの設定の、読む部分だけの形。ほかの値は、そのまま比べる。
const styleSchema = z.object({
  preferInHeader: z.string(),
  preferInBody: z.string(),
  preferInList: z.string(),
  strict: z.boolean(),
});

const configSchema = z.looseObject({
  rules: z.looseObject({
    "preset-ja-technical-writing": z.looseObject({
      "no-mix-dearu-desumasu": styleSchema,
    }),
  }),
});

async function readConfig(config: string) {
  const text = await Bun.file(join(REPO_ROOT, config)).text();
  // 設定のファイルは、コメント付きの JSON である。コメントの行を除いて読む。
  const json = text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  return configSchema.parse(JSON.parse(json));
}

// 文体の指定を除いた、残りの設定。
function withoutStyle(config: Awaited<ReturnType<typeof readConfig>>) {
  const { "no-mix-dearu-desumasu": _style, ...technical } =
    config.rules["preset-ja-technical-writing"];
  return {
    ...config,
    rules: { ...config.rules, "preset-ja-technical-writing": technical },
  };
}

describe("the two configs", () => {
  test("differ only in the preferred style", async () => {
    const dearu = withoutStyle(await readConfig(DEARU_CONFIG));
    const desumasu = withoutStyle(await readConfig(DESUMASU_CONFIG));

    expect(dearu).toEqual(desumasu);
  });

  test("prefer the dearu style everywhere in the dearu config", async () => {
    const config = await readConfig(DEARU_CONFIG);

    expect(
      config.rules["preset-ja-technical-writing"]["no-mix-dearu-desumasu"],
    ).toEqual({
      preferInHeader: "である",
      preferInBody: "である",
      preferInList: "である",
      strict: false,
    });
  });

  test("prefer the desumasu style everywhere in the desumasu config", async () => {
    const config = await readConfig(DESUMASU_CONFIG);

    expect(
      config.rules["preset-ja-technical-writing"]["no-mix-dearu-desumasu"],
    ).toEqual({
      preferInHeader: "ですます",
      preferInBody: "ですます",
      preferInList: "ですます",
      strict: false,
    });
  });
});

// 固定の悪い文を渡して、期待する指摘が出ることを確かめる。
// 文書が1件も指摘されずに通るとき、規則が読まれていないのか、守られているのかを見分けるため。
const SAMPLE_FILE = join(REPO_ROOT, "docs/development/sample.md");
const DESUMASU_SAMPLE_FILE = join(REPO_ROOT, "docs/guide/sample.md");

async function findingsOf(
  linter: typeof dearuLinter,
  text: string,
  file: string,
) {
  const result = await linter.lintText(text, file);
  return result.messages.map(({ ruleId, message }) => ({ ruleId, message }));
}

async function ruleIdsOf(
  linter: typeof dearuLinter,
  text: string,
  file: string,
) {
  return (await findingsOf(linter, text, file)).map(({ ruleId }) => ruleId);
}

describe("the dearu config", () => {
  test("reports a desumasu sentence", async () => {
    const ruleIds = await ruleIdsOf(
      dearuLinter,
      "これは試験です。\n",
      SAMPLE_FILE,
    );

    expect(ruleIds).toContain("ja-technical-writing/no-mix-dearu-desumasu");
  });

  test("reports a latin word without spaces", async () => {
    const ruleIds = await ruleIdsOf(
      dearuLinter,
      "これはAPIである。\n",
      SAMPLE_FILE,
    );

    expect(ruleIds).toContain(
      "ja-spacing/ja-space-between-half-and-full-width",
    );
  });

  test("reports a term of the dictionary", async () => {
    const findings = await findingsOf(
      dearuLinter,
      "ワークアイテムを足す。\n",
      SAMPLE_FILE,
    );

    expect(findings.map(({ message }) => message).join("\n")).toContain(
      "ワークアイテム => 作業項目",
    );
  });

  test("reports a full-width colon", async () => {
    const findings = await findingsOf(
      dearuLinter,
      "- 例：これだ。\n",
      SAMPLE_FILE,
    );

    expect(findings.map(({ message }) => message).join("\n")).toContain(
      "コロンは、半角で書き",
    );
  });

  test("reports a colon without a space after it", async () => {
    const findings = await findingsOf(
      dearuLinter,
      "- 理由:これだ。\n",
      SAMPLE_FILE,
    );

    expect(findings.map(({ message }) => message).join("\n")).toContain(
      "コロンの後ろには",
    );
  });

  test.each([
    ["in a sentence", "- afk-factory を使う。\n"],
    ["at the end of a sentence", "- 使うのは afk-factory。\n"],
    ["in a heading", "# afk-factory\n"],
    ["before a code", "- afk-factory の `docs/` を読む。\n"],
  ])("reports the old name of the product %s", async (_case, text) => {
    const findings = await findingsOf(dearuLinter, text, SAMPLE_FILE);

    expect(findings.map(({ message }) => message).join("\n")).toContain(
      "製品の名前は",
    );
  });

  test.each([
    ["a code", "- `afk-factory` を消す。\n"],
    ["a path", "- ~/.local/share/afk-factory/ を読む。\n"],
    ["a longer name", "- afk-factory-dev を読む。\n"],
  ])("lets %s keep the name as it is", async (_case, text) => {
    const findings = await findingsOf(dearuLinter, text, SAMPLE_FILE);

    expect(findings.map(({ message }) => message).join("\n")).not.toContain(
      "製品の名前は",
    );
  });

  test("ignores a violation inside quotes", async () => {
    const findings = await findingsOf(
      dearuLinter,
      "画面には「これは試験です。」と出す。\n",
      SAMPLE_FILE,
    );

    expect(findings).toEqual([]);
  });

  test("reports the same violation outside quotes", async () => {
    const ruleIds = await ruleIdsOf(
      dearuLinter,
      "画面にはこれは試験です。と出す。\n",
      SAMPLE_FILE,
    );

    expect(ruleIds).toContain("ja-technical-writing/no-mix-dearu-desumasu");
  });

  test("does not let an unclosed quote hide the lines after it", async () => {
    const text =
      "未閉じの「引用がある。\n\nこれは試験です。\n\n次の段落で「確認」と終わる。」\n";
    const ruleIds = await ruleIdsOf(dearuLinter, text, SAMPLE_FILE);

    expect(ruleIds).toContain("ja-technical-writing/no-mix-dearu-desumasu");
  });
});

describe("the desumasu config", () => {
  test("reports a dearu sentence", async () => {
    const ruleIds = await ruleIdsOf(
      desumasuLinter,
      "これは試験である。\n",
      DESUMASU_SAMPLE_FILE,
    );

    expect(ruleIds).toContain("ja-technical-writing/no-mix-dearu-desumasu");
  });

  test("accepts a desumasu sentence", async () => {
    const findings = await findingsOf(
      desumasuLinter,
      "これは試験です。\n",
      DESUMASU_SAMPLE_FILE,
    );

    expect(findings).toEqual([]);
  });
});

describe("the textlint CLI", () => {
  // CLI は、ファイルの探索で glob を使う。文書を調べるテストは glob を通らないので、1回だけ起動する。
  test("expands a file with glob and reads a document", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        "--bun",
        join(REPO_ROOT, "node_modules/.bin/textlint"),
        "--config",
        join(REPO_ROOT, DEARU_CONFIG),
        "docs/development/writing.md",
      ],
      { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
    );

    expect(await child.exited).toBe(0);
  });
});
