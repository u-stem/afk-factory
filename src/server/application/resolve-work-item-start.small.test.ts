import { describe, expect, test } from "bun:test";

import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  newAttempt,
  type Preparation,
  type PreparationView,
  preparationView,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const ITEM = { id: "item-1", status: "todo", repository: null } as const;
const DRAFT: ConfigDraft = {
  setup: [],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

function awaiting(draft: ConfigDraft | null): PreparationView | null {
  const attempt: Preparation = {
    ...newAttempt({
      id: "prep-1",
      repository: { githubId: null, fullName: "acme/web" },
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    state: "awaiting_approval",
    draft,
  };
  return preparationView(attempt, false);
}

function blocks(reason: "missing_config" | "invalid_config" | null) {
  const mark: Pick<StartBlocks, "get"> = {
    get: () =>
      reason === "missing_config"
        ? { reason, repository: "acme/web" }
        : reason === "invalid_config"
          ? {
              reason,
              repository: "acme/web",
              issues: { items: [], omitted: 0 },
            }
          : undefined,
  };
  return mark;
}

describe("resolveWorkItemStart", () => {
  test("asks to review a draft that awaits approval", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      () => awaiting(DRAFT),
    );

    expect(result.startBlocker).toBe("config_awaiting_approval");
  });

  // 案のない承認待ちは、設定の画面の行が何も出さない。項目も、承認待ちとは言わない。
  test("keeps the missing config for an awaiting attempt without a draft", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      () => awaiting(null),
    );

    expect(result.startBlocker).toBe("missing_config");
  });

  test("gives no preparation for an awaiting attempt without a draft", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      () => awaiting(null),
    );

    expect(result.preparation).toBeNull();
  });

  test.each([
    ["no mark", null],
    ["an invalid config", "invalid_config"],
  ] as const)("does not look up the preparation for %s", (_case, reason) => {
    const asked: string[] = [];

    resolveWorkItemStart(ITEM, ["acme/web"], blocks(reason), (repository) => {
      asked.push(repository);
      return null;
    });

    expect(asked).toEqual([]);
  });

  test("looks up the preparation of the repository in use", () => {
    const asked: string[] = [];

    resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      (repository) => {
        asked.push(repository);
        return null;
      },
    );

    expect(asked).toEqual(["acme/web"]);
  });
});
