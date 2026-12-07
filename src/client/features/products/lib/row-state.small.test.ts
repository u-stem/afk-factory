import { describe, expect, test } from "bun:test";

import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { rowStateSentence } from "@/client/features/products/lib/row-state";

type Row = Pick<RepositorySummary, "preparation"> & {
  ci: Pick<RepositorySummary["ci"], "state">;
};

const NO_DRAFT = { id: "p1", version: 1 } as const;

describe("rowStateSentence", () => {
  test.each<[string, Row["preparation"], string]>([
    ["drafting", { kind: "drafting", queued: false }, "設定の案を作っています"],
    [
      "queued",
      { kind: "drafting", queued: true },
      "設定の案を作る順番を待っています",
    ],
    [
      "verify queued",
      { kind: "verify_queued", ...NO_DRAFT },
      "設定の案を確かめる順番を待っています",
    ],
    ["verifying", { kind: "verifying" }, "設定のコマンドを流しています"],
    [
      "in review",
      {
        kind: "in_review",
        prNumber: 12,
        prUrl: "https://example.test/pull/12",
      },
      "設定の PR #12 の確認を待っています",
    ],
    ["dismissed", { kind: "dismissed", ...NO_DRAFT }, "設定の案をやめました"],
    [
      "failed",
      {
        kind: "failed",
        ...NO_DRAFT,
        failureKind: "timed_out",
        excluded: [],
        detail: null,
        usage: null,
      },
      "設定の案を作れませんでした",
    ],
    [
      "done",
      {
        kind: "done",
        prNumber: 12,
        prUrl: "https://example.test/pull/12",
        usage: null,
      },
      "設定の PR #12 がマージされました",
    ],
    [
      "config missing",
      { kind: "config_missing", ...NO_DRAFT },
      "設定のファイルがありません",
    ],
    [
      "config missing without an attempt",
      { kind: "no_draft" },
      "設定のファイルがありません",
    ],
  ])("says the preparation state (%s)", (_case, preparation, sentence) => {
    expect(
      rowStateSentence({ preparation, blocker: null, ci: { state: "safe" } }),
    ).toBe(sentence);
  });

  test.each([
    [
      "needs a decision",
      "needs_decision",
      "CI が、エージェントのコードに secrets を渡すおそれがあります",
    ],
    ["accepted", "accepted", "CI の危険を受け入れています"],
    ["held", "held", "ワークフローの変更を止めて進めています"],
    ["unchecked", "unchecked", "CI をまだ確かめていません"],
  ] as const)("says the CI state (%s)", (_case, state, sentence) => {
    expect(
      rowStateSentence({ preparation: null, blocker: null, ci: { state } }),
    ).toBe(sentence);
  });

  test("says the sentence of the awaiting draft", () => {
    const draft = {
      setup: [],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: [],
    };

    expect(
      rowStateSentence({
        blocker: null,
        preparation: {
          kind: "awaiting_approval",
          ...NO_DRAFT,
          draft,
          approval: null,
          notice: null,
        },
        ci: { state: "safe" },
      }),
    ).toBe("設定の案を確かめてください");
  });

  test("says nothing for a safe CI and no preparation", () => {
    expect(
      rowStateSentence({
        preparation: null,
        blocker: null,
        ci: { state: "safe" },
      }),
    ).toBeUndefined();
  });

  test("puts the preparation before the CI", () => {
    expect(
      rowStateSentence({
        preparation: { kind: "verifying" },
        blocker: null,
        ci: { state: "accepted" },
      }),
    ).toBe("設定のコマンドを流しています。CI の危険を受け入れています");
  });

  test("puts what blocks the repository before everything else", () => {
    expect(
      rowStateSentence({
        preparation: { kind: "verifying" },
        blocker: {
          kind: "access",
          reason: "no_push",
          checkedAt: "2026-12-05T00:05:00.000Z",
        },
        ci: { state: "accepted" },
      }),
    ).toBe(
      "リポジトリに push できません。設定のコマンドを流しています。CI の危険を受け入れています",
    );
  });

  test("says the config file that does not fit the shape", () => {
    expect(
      rowStateSentence({
        preparation: null,
        blocker: { kind: "invalid_config", issues: { items: [], omitted: 0 } },
        ci: { state: "safe" },
      }),
    ).toBe(".afk-factory/config.json の形が正しくありません");
  });
});
