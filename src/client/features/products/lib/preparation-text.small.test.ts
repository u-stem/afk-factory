import { describe, expect, test } from "bun:test";

import {
  commandNoteParts,
  draftFailureText,
  excludedNoteParts,
  excludedSummaryText,
  PREPARATION_STALE_MESSAGE,
  preparationActionLabel,
  preparationFailureMessage,
  removedChecksParts,
} from "@/client/features/products/lib/preparation-text";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { code, codeAfterBreak, plain } from "@/client/lib/text-parts";

describe("commandNoteParts", () => {
  test("says nothing for a command the person edited", () => {
    expect(commandNoteParts({ source: null, reason: null })).toEqual([]);
  });

  test("names the file and key, then the reason", () => {
    expect(
      commandNoteParts({
        source: { path: "package.json", key: "scripts.test" },
        reason: "テストを流すため",
      }),
    ).toEqual([
      code("package.json"),
      plain(" の "),
      codeAfterBreak("scripts.test"),
      plain(" から"),
      plain("\u00a0· "),
      plain("テストを流すため"),
    ]);
  });

  test("names only the file when no key is given", () => {
    expect(
      commandNoteParts({
        source: { path: "bun.lock", key: null },
        reason: "依存",
      }),
    ).toEqual([
      code("bun.lock"),
      plain(" から"),
      plain("\u00a0· "),
      plain("依存"),
    ]);
  });

  test("shows only the reason without a source", () => {
    expect(commandNoteParts({ source: null, reason: "依存" })).toEqual([
      plain("依存"),
    ]);
  });
});

describe("excludedNoteParts", () => {
  test("shows the agent's reason", () => {
    expect(
      excludedNoteParts({
        by: "agent",
        run: "x",
        reason: "secrets が要るため",
      }),
    ).toEqual([plain("secrets が要るため")]);
  });

  test("explains the factory's exclusion", () => {
    expect(
      excludedNoteParts({ by: "factory", run: "x", reason: "流れ" }),
    ).toEqual([
      plain(
        "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
      ),
    ]);
  });
});

describe("removedChecksParts", () => {
  test("lists the removed checks in code", () => {
    expect(removedChecksParts(["test", "lint"])).toEqual([
      plain("消えた検証: "),
      code("test"),
      plain("、"),
      code("lint"),
    ]);
  });
});

describe("excludedSummaryText", () => {
  test("counts the excluded commands", () => {
    expect(excludedSummaryText(2)).toBe("入れなかったコマンド（2 件）");
  });
});

describe("draftFailureText", () => {
  test.each([
    ["timed_out", "時間の上限に達しました。"],
    ["budget_exceeded", "費用の上限に達しました。"],
    ["agent_error", "エージェントが失敗しました。"],
    ["extension_mismatch", "エージェントの起動の確かめが合いませんでした。"],
    ["worktree_changed", "読むだけの場所が書き換えられました。"],
    ["worktree_unavailable", "読むだけの場所を作れませんでした。"],
    ["invalid_draft", "案が決まった形に合いませんでした。"],
    ["interrupted", "途中で止まることが続きました。"],
    [
      "unexpected_error",
      "思わぬ失敗が起きました。サーバーのログを確かめてください。",
    ],
  ] as const)("explains the failure (%s)", (kind, text) => {
    expect(draftFailureText(kind)).toBe(text);
  });
});

describe("preparationActionLabel", () => {
  test.each([
    ["redraft", "acme/web の設定の案を作り直す"],
    ["dismiss", "acme/web の設定の案をやめる"],
  ] as const)(
    "names the repository for screen readers (%s)",
    (action, label) => {
      expect(preparationActionLabel("acme/web", action)).toBe(label);
    },
  );
});

describe("preparationFailureMessage", () => {
  test.each([
    ["stale", PREPARATION_STALE_MESSAGE],
    ["not_found", "このリポジトリは、もうプロダクトにありません。"],
    [
      "invalid",
      "送った値を、サーバーが受け付けませんでした。もう一度お試しください。",
    ],
    ["network", connectionFailureMessage("network")],
    ["server", connectionFailureMessage("server")],
  ] as const)("explains the failure (%s)", (reason, message) => {
    expect(preparationFailureMessage(reason)).toBe(message);
  });
});
