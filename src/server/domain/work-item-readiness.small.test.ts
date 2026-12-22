import { describe, expect, test } from "bun:test";

import {
  JUDGEMENT_SCRATCH_STALE_MARGIN,
  JUDGEMENT_SCRATCH_STALE_MS,
} from "@/server/domain/judgement-scratch";
import {
  factoryReadinessItems,
  isReady,
  READINESS_LIMITS,
  READINESS_MCP_LIMIT,
  type WorkItemReadiness,
} from "@/server/domain/work-item-readiness";

describe("factoryReadinessItems", () => {
  test("reports an undecided product", () => {
    expect(
      factoryReadinessItems({
        productRepositories: undefined,
        repository: null,
      }),
    ).toEqual([{ kind: "product", blocker: "no_product" }]);
  });

  test("reports a product that has no repository", () => {
    expect(
      factoryReadinessItems({ productRepositories: [], repository: null }),
    ).toEqual([{ kind: "repository", blocker: "no_repository" }]);
  });

  test("reports an unchosen repository when the product has several", () => {
    expect(
      factoryReadinessItems({
        productRepositories: ["acme/web", "acme/api"],
        repository: null,
      }),
    ).toEqual([{ kind: "repository", blocker: "repository_not_chosen" }]);
  });

  test("reports nothing when the product has exactly one repository", () => {
    expect(
      factoryReadinessItems({
        productRepositories: ["acme/web"],
        repository: null,
      }),
    ).toEqual([]);
  });

  test("reports nothing when one of several repositories is chosen", () => {
    expect(
      factoryReadinessItems({
        productRepositories: ["acme/web", "acme/api"],
        repository: "acme/api",
      }),
    ).toEqual([]);
  });

  test("reports an unchosen repository when the chosen one is gone", () => {
    expect(
      factoryReadinessItems({
        productRepositories: ["acme/web", "acme/api"],
        repository: "acme/old",
      }),
    ).toEqual([{ kind: "repository", blocker: "repository_not_chosen" }]);
  });
});

describe("isReady", () => {
  const judged: WorkItemReadiness = { items: [], agent: "judged" };

  test("is ready when nothing is missing and the agent judged", () => {
    expect(isReady(judged)).toBe(true);
  });

  test("is not ready when an item is missing", () => {
    expect(
      isReady({
        items: [{ kind: "description", text: "完了の条件を書いてください" }],
        agent: "judged",
      }),
    ).toBe(false);
  });

  test("is not ready when the agent gave no judgement", () => {
    expect(isReady({ items: [], agent: "timed_out" })).toBe(false);
  });
});

describe("isReady when held", () => {
  test("is not ready when the agent check is held", () => {
    expect(isReady({ items: [], agent: "held" })).toBe(false);
  });
});

describe("READINESS_LIMITS", () => {
  test("allows at most 90 seconds and 0.5 USD for one check", () => {
    expect([READINESS_LIMITS.timeoutMs, READINESS_LIMITS.budgetUsd]).toEqual([
      90_000, 0.5,
    ]);
  });
});

describe("READINESS_MCP_LIMIT", () => {
  test("stops the agent before a client gives up on the call after 60 seconds", () => {
    expect(READINESS_MCP_LIMIT.timeoutMs).toBe(50_000);
  });
});

describe("READINESS_LIMITS and the stale bound of the scratch folders", () => {
  test("keeps the time limit within the margin of the stale bound", () => {
    expect(
      READINESS_LIMITS.timeoutMs * JUDGEMENT_SCRATCH_STALE_MARGIN,
    ).toBeLessThanOrEqual(JUDGEMENT_SCRATCH_STALE_MS);
  });

  test("keeps the stale bound far above the time that a running check can take", () => {
    // 時間の上限と、ログインの読み出し(10秒)を足した値の、5倍以上である。
    expect(JUDGEMENT_SCRATCH_STALE_MS).toBeGreaterThanOrEqual(
      (READINESS_LIMITS.timeoutMs + 10_000) * 5,
    );
  });
});
