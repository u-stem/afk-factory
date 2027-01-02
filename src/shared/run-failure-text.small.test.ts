import { describe, expect, test } from "bun:test";

import {
  BUDGET_USED_UP_DETAIL_PREFIX as SERVER_BUDGET_USED_UP_DETAIL_PREFIX,
  DECISION_PAUSE_REASONS,
  FAILURE_KINDS,
  FIX_NOT_STARTED_DETAIL_PREFIX as SERVER_FIX_NOT_STARTED_DETAIL_PREFIX,
  NO_COMMITS_DETAIL as SERVER_NO_COMMITS_DETAIL,
  PAUSE_REASONS,
} from "@/server/domain/run";
import type {
  FailureKind,
  WorkItemKind,
  WorkItemSource,
} from "@/shared/api-types";
import {
  BUDGET_USED_UP_DETAIL_PREFIX,
  FAILURE_TEXTS,
  failureAdviceOf,
  FIX_NOT_STARTED_DETAIL_PREFIX,
  isDecisionPauseReason,
  NO_COMMITS_DETAIL,
  pushAllowedOverMcpLines,
} from "@/shared/run-failure-text";

describe("NO_COMMITS_DETAIL", () => {
  test("is the sentence that the server writes when the agent made no commits", () => {
    expect(NO_COMMITS_DETAIL).toBe(SERVER_NO_COMMITS_DETAIL);
  });
});

describe("the first sentences of the details that the factory writes before the problems", () => {
  test("is the same for the fix that was not started", () => {
    expect(FIX_NOT_STARTED_DETAIL_PREFIX).toBe(
      SERVER_FIX_NOT_STARTED_DETAIL_PREFIX,
    );
  });

  test("is the same for the budget that was used up", () => {
    expect(BUDGET_USED_UP_DETAIL_PREFIX).toBe(
      SERVER_BUDGET_USED_UP_DETAIL_PREFIX,
    );
  });
});

describe("FAILURE_TEXTS", () => {
  test.each([
    ["conflict_unsupported", "ファクトリーでは解消できない衝突です"],
    ["conflict_unresolved", "衝突を解消できませんでした"],
    [
      "review_state_unsafe",
      "承認か自動マージがあるか、読めなかったため、ファクトリーか、MCP で接続したエージェントが依頼した修正を進めませんでした",
    ],
  ] as const)(
    "names the failure of a conflict resolution or an automatic fix (%s)",
    (kind, text) => {
      expect(FAILURE_TEXTS[kind]).toBe(text);
    },
  );

  test("ends no text with a full stop, so that a label reads like the others", () => {
    expect(
      Object.values(FAILURE_TEXTS).filter((text) => text.endsWith("。")),
    ).toEqual([]);
  });
});

describe("isDecisionPauseReason", () => {
  test.each(PAUSE_REASONS)(
    "gives the same answer as the server for the reason %s",
    (reason) => {
      expect(isDecisionPauseReason(reason)).toBe(
        DECISION_PAUSE_REASONS.some((candidate) => candidate === reason),
      );
    },
  );

  test("is false for a run that is not paused", () => {
    expect(isDecisionPauseReason(null)).toBe(false);
  });

  test("is false for a word that is not a reason", () => {
    expect(isDecisionPauseReason("toString")).toBe(false);
  });
});

describe("failureAdviceOf", () => {
  test("tells what to do for every failure that stops an item", () => {
    const silent = FAILURE_KINDS.filter(
      (failureKind) =>
        failureAdviceOf({
          kind: "feature",
          source: "ui",
          status: "failed",
          run: { failureKind },
        }) === undefined,
    );

    // 修正の実行だけが持つ失敗で、タスクは確認待ちのまま残る。
    expect(silent).toEqual([
      "branch_diverged",
      "head_changed",
      "conflict_unsupported",
      "conflict_unresolved",
      "review_state_unsafe",
    ]);
  });

  // 種別と追加元ごとの文。
  const adviceFor = (
    kind: WorkItemKind,
    source: WorkItemSource,
    failureKind: FailureKind,
  ) =>
    failureAdviceOf({ kind, source, status: "failed", run: { failureKind } });

  test.each([
    ["a review", "review", "github_pull_request"],
    ["an audit", "investigation", "audit"],
  ] as const)(
    "does not ask to rewrite the description of %s, which the person did not write",
    (_case, kind, source) => {
      expect(adviceFor(kind, source, "no_result")).toBe("やり直してください。");
    },
  );

  test("asks to rewrite the description of an investigation that the person asked for", () => {
    expect(adviceFor("investigation", "ui", "no_result")).toBe(
      "何を知りたいか分かるように説明を書き直してから、やり直してください。",
    );
  });

  test.each([
    ["a review", "review", "github_pull_request"],
    ["an audit", "investigation", "audit"],
    ["the setup of a repository", "setup", "ui"],
  ] as const)(
    "does not ask to split %s, which cannot be split",
    (_case, kind, source) => {
      expect(adviceFor(kind, source, "budget_exceeded")).toBe(
        "上限を上げてから、やり直してください。",
      );
    },
  );

  test("asks to reissue a leaked value before anything else", () => {
    expect(adviceFor("feature", "ui", "leak_found")).toStartWith(
      "本物の値なら、すぐに発行し直してください。",
    );
  });

  test("asks to split other items that reached a limit", () => {
    expect(adviceFor("feature", "ui", "time_exceeded")).toBe(
      "タスクを小さく分けるか、上限を上げてから、やり直してください。",
    );
  });

  test.each([
    ["waits for an input", "awaiting_input", { failureKind: "no_commits" }],
    ["failed without a reason", "failed", { failureKind: null }],
    ["failed without a run", "failed", null],
  ] as const)("says nothing for an item that %s", (_case, status, run) => {
    expect(
      failureAdviceOf({ kind: "feature", source: "ui", status, run }),
    ).toBeUndefined();
  });
});

describe("pushAllowedOverMcpLines", () => {
  test("says that the change to CI files was approved over MCP", () => {
    expect(pushAllowedOverMcpLines({ pushAllowedEntry: "mcp" })).toEqual([
      "MCP からワークフローの変更を承認しました。",
    ]);
  });

  test.each([
    ["allowed on the screen", { pushAllowedEntry: "screen" as const }],
    ["not allowed", { pushAllowedEntry: null }],
    ["without the field, from an older server", {}],
  ])("says nothing for a run %s", (_case, run) => {
    expect(pushAllowedOverMcpLines(run)).toEqual([]);
  });
});
