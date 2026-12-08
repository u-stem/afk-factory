import { describe, expect, test } from "bun:test";

import {
  CONFIG_MISSING_TEXT,
  rowStateSentence,
} from "@/client/features/products/lib/row-state";

describe("CONFIG_MISSING_TEXT", () => {
  test("says that the config file is missing and an initial setup item adds it", () => {
    expect(CONFIG_MISSING_TEXT).toBe(
      "設定のファイルがないので、「初期設定」の作業項目で足せます",
    );
  });
});

describe("rowStateSentence", () => {
  test("says that the config file is missing", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        blocker: null,
        ci: { state: "safe" },
      }),
    ).toBe(CONFIG_MISSING_TEXT);
  });

  test.each([
    [
      "needs a decision",
      "needs_decision",
      "CI が、エージェントのコードに secrets を渡すおそれがあります",
    ],
    ["accepted", "accepted", "CI の危険を受け入れています"],
    ["held", "held", "ワークフローの変更だけ止めています"],
    ["unchecked", "unchecked", "CI をまだ確かめていません"],
  ] as const)("says the CI state (%s)", (_case, state, sentence) => {
    expect(
      rowStateSentence({ configMissing: false, blocker: null, ci: { state } }),
    ).toBe(sentence);
  });

  test("says nothing for a safe CI and a known config file", () => {
    expect(
      rowStateSentence({
        configMissing: false,
        blocker: null,
        ci: { state: "safe" },
      }),
    ).toBeUndefined();
  });

  test("puts the missing config file before the CI", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        blocker: null,
        ci: { state: "accepted" },
      }),
    ).toBe(`${CONFIG_MISSING_TEXT}。CI の危険を受け入れています`);
  });

  test("puts what blocks the repository before everything else", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        blocker: {
          kind: "access",
          reason: "no_push",
          checkedAt: "2026-12-05T00:05:00.000Z",
        },
        ci: { state: "accepted" },
      }),
    ).toBe(
      `リポジトリに push できません。${CONFIG_MISSING_TEXT}。CI の危険を受け入れています`,
    );
  });

  test("says the config file that does not fit the shape", () => {
    expect(
      rowStateSentence({
        configMissing: false,
        blocker: { kind: "invalid_config", issues: { items: [], omitted: 0 } },
        ci: { state: "safe" },
      }),
    ).toBe(".afk-factory/config.json の形が正しくありません");
  });
});
