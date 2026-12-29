import { describe, expect, test } from "bun:test";

import {
  CONFIG_MISSING_TEXT,
  CONFIG_SETUP_IN_PROGRESS_TEXT,
  configMissingText,
  rowStateSentence,
} from "@/client/features/products/lib/row-state";

describe("CONFIG_MISSING_TEXT", () => {
  test("says that the config file is missing and an initial setup item adds it", () => {
    expect(CONFIG_MISSING_TEXT).toBe(
      "設定のファイルがないので「初期設定」のタスクで追加できます",
    );
  });
});

describe("CONFIG_SETUP_IN_PROGRESS_TEXT", () => {
  test("says that the setup item that adds the config file is in progress", () => {
    expect(CONFIG_SETUP_IN_PROGRESS_TEXT).toBe(
      "設定のファイルを追加する「初期設定」のタスクが進んでいます",
    );
  });
});

describe("configMissingText", () => {
  test("says the setup item can add the file when none is in progress", () => {
    expect(
      configMissingText({ configMissing: true, setupInProgress: false }),
    ).toBe(CONFIG_MISSING_TEXT);
  });

  test("says the setup item is in progress when one is unfinished", () => {
    expect(
      configMissingText({ configMissing: true, setupInProgress: true }),
    ).toBe(CONFIG_SETUP_IN_PROGRESS_TEXT);
  });

  test("says nothing when the config file is not known to be missing", () => {
    expect(
      configMissingText({ configMissing: false, setupInProgress: true }),
    ).toBeUndefined();
  });
});

describe("rowStateSentence", () => {
  test("says that the config file is missing", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        setupInProgress: false,
        blocker: null,
      }),
    ).toBe(CONFIG_MISSING_TEXT);
  });

  test("says nothing for a known config file and no reason that blocks", () => {
    expect(
      rowStateSentence({
        configMissing: false,
        setupInProgress: false,
        blocker: null,
      }),
    ).toBeUndefined();
  });

  test("says that the setup item is in progress when one is unfinished", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        setupInProgress: true,
        blocker: null,
      }),
    ).toBe(CONFIG_SETUP_IN_PROGRESS_TEXT);
  });

  test("puts what blocks the repository before the missing config file", () => {
    expect(
      rowStateSentence({
        configMissing: true,
        setupInProgress: false,
        blocker: {
          kind: "access",
          reason: "no_push",
          checkedAt: "2026-12-05T00:05:00.000Z",
        },
      }),
    ).toBe(`リポジトリに push できません。${CONFIG_MISSING_TEXT}`);
  });

  test("says the config file that does not fit the shape", () => {
    expect(
      rowStateSentence({
        configMissing: false,
        setupInProgress: false,
        blocker: { kind: "invalid_config", issues: { items: [], omitted: 0 } },
      }),
    ).toBe(".afk-factory/config.json の形が正しくありません");
  });
});
