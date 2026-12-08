import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createLinter, loadTextlintrc } from "textlint";
import { z } from "zod";

// 文書の書き方が、textlint の決まりに合っているかを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりの根拠は docs/development/writing.md にある。値は .textlintrc.json と prh.yml にある。
// 検査の決まりと限界は docs/development/testing.md の「文書の書き方」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

// 設定のファイル。だ・である調の文書用と、です・ます調の文書用。
const DEARU_CONFIG = ".textlintrc.json";
const DESUMASU_CONFIG = ".textlintrc.desumasu.json";

// です・ます調で書く文書。README.md と docs/guide/ の下。ほかは、だ・である調で書く。
function isDesumasu(file: string): boolean {
  return file === "README.md" || file.startsWith("docs/guide/");
}

// 失敗したときに、決まりの根拠と、設定の場所を示す。
const HOW_TO_FIX =
  "Fix the wording. The basis is in docs/development/writing.md, and the rules are in .textlintrc.json, prh.yml and prh-notation.yml.";

const documents = [
  "CLAUDE.md",
  "README.md",
  ...Array.from(new Bun.Glob("docs/**/*.md").scanSync({ cwd: REPO_ROOT })),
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
