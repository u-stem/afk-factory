import { describe, expect, test } from "bun:test";

import type {
  AddWorkItemBody,
  ReadinessCheckResult,
  WorkItemReadiness,
} from "@/client/features/work-items/api/work-items-api";
import {
  IDLE_VIEW,
  isStale,
  readinessKey,
  readinessMetaText,
  settleCheck,
  summarizeReadiness,
} from "@/client/features/work-items/lib/readiness-check";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

const BODY: AddWorkItemBody = {
  title: "検索を速くする",
  kind: "feature",
  description: "遅い。",
  productId: null,
  repository: null,
};

const READY: WorkItemReadiness = { items: [], agent: "judged", ready: true };

const MISSING: WorkItemReadiness = {
  items: [
    { kind: "product", blocker: "no_product" },
    { kind: "repository", blocker: "repository_not_chosen" },
    { kind: "description", text: "完了の条件を書いてください" },
  ],
  agent: "judged",
  ready: false,
};

describe("readinessKey", () => {
  test("is the same for the same input", () => {
    expect(readinessKey({ ...BODY })).toBe(readinessKey(BODY));
  });

  test.each([
    ["title", { title: "別のタイトル" }],
    ["kind", { kind: "bug" }],
    ["description", { description: "" }],
    ["product", { productId: "p1" }],
    ["repository", { repository: "acme/web" }],
  ])("differs when the %s differs", (_field, change) => {
    expect(readinessKey({ ...BODY, ...change })).not.toBe(readinessKey(BODY));
  });
});

describe("isStale", () => {
  const done = { phase: "done", readiness: READY, key: "a" } as const;

  test("is false for the input that was checked", () => {
    expect(isStale(done, "a")).toBe(false);
  });

  test("is true once the input differs", () => {
    expect(isStale(done, "b")).toBe(true);
  });

  test.each([
    ["nothing shown", IDLE_VIEW],
    ["a running check", { phase: "checking" }],
    ["a refused check", { phase: "busy" }],
  ] as const)("is false with %s", (_case, view) => {
    expect(isStale(view, "b")).toBe(false);
  });
});

describe("settleCheck", () => {
  test("shows the answer with the input that was checked", () => {
    expect(settleCheck({ ok: true, readiness: READY }, "k").view).toEqual({
      phase: "done",
      readiness: READY,
      key: "k",
    });
  });

  test("tells the form that the input was valid", () => {
    expect(settleCheck({ ok: true, readiness: READY }, "k").outcome).toEqual({
      kind: "valid",
    });
  });

  test("shows that another check runs, and leaves the fields alone", () => {
    expect(settleCheck({ ok: false, reason: "busy" }, "k")).toEqual({
      view: { phase: "busy" },
      outcome: { kind: "busy" },
    });
  });

  test("hands the field errors to the form like a failed save, and shows nothing", () => {
    const errors = [{ field: "title", code: "required" }] as const;

    expect(settleCheck({ ok: false, reason: "invalid", errors }, "k")).toEqual({
      view: IDLE_VIEW,
      outcome: { kind: "failed", failure: { reason: "invalid", errors } },
    });
  });

  test.each(["network", "server"] as const)(
    "hands a %s failure to the form and shows nothing",
    (reason) => {
      const result: ReadinessCheckResult = { ok: false, reason };

      expect(settleCheck(result, "k")).toEqual({
        view: IDLE_VIEW,
        outcome: { kind: "failed", failure: { reason } },
      });
    },
  );
});

describe("summarizeReadiness", () => {
  test("is ready when nothing is missing and the agent judged", () => {
    expect(summarizeReadiness(READY)).toEqual({ kind: "ready" });
  });

  test("separates what the factory decided from what the agent wrote", () => {
    expect(summarizeReadiness(MISSING)).toEqual({
      kind: "missing",
      factory: [
        START_BLOCKER_LABELS.no_product,
        START_BLOCKER_LABELS.repository_not_chosen,
      ],
      agent: ["完了の条件を書いてください"],
    });
  });

  test("keeps the text of the agent as it is", () => {
    const readiness: WorkItemReadiness = {
      items: [{ kind: "description", text: "<b>[x](http://a.example)</b>" }],
      agent: "judged",
      ready: false,
    };

    expect(summarizeReadiness(readiness)).toMatchObject({
      agent: ["<b>[x](http://a.example)</b>"],
    });
  });

  test("gives the reason when the agent gave no judgement, with what the factory decided", () => {
    const readiness: WorkItemReadiness = {
      items: [{ kind: "repository", blocker: "no_repository" }],
      agent: "usage_limited",
      ready: false,
    };

    expect(summarizeReadiness(readiness)).toEqual({
      kind: "unjudged",
      factory: [START_BLOCKER_LABELS.no_repository],
      note: "利用の上限に達しているので、説明の足りない点は確かめていません。",
    });
  });

  test("tells that the check is stopped for an update when held", () => {
    const readiness: WorkItemReadiness = {
      items: [],
      agent: "held",
      ready: false,
    };

    expect(summarizeReadiness(readiness)).toEqual({
      kind: "unjudged",
      factory: [],
      note: "更新の準備のため、エージェントの確かめを止めています。少ししてから、もう一度確かめてください。",
    });
  });

  test("gives the reason even when the factory found nothing", () => {
    const readiness: WorkItemReadiness = {
      items: [],
      agent: "timed_out",
      ready: false,
    };

    expect(summarizeReadiness(readiness)).toMatchObject({
      kind: "unjudged",
      factory: [],
    });
  });
});

describe("readinessMetaText", () => {
  test("keeps the basis while the input is the same", () => {
    expect(readinessMetaText(false, "根拠")).toBe("根拠");
  });

  test("says the result is from before the change once the input changed", () => {
    expect(readinessMetaText(true, "根拠")).toBe(
      "入力を変えたので変える前の結果です。",
    );
  });

  test("adds no line while the input is the same and there is no basis", () => {
    expect(readinessMetaText(false, undefined)).toBeUndefined();
  });

  test("says the result is from before the change even without a basis", () => {
    expect(readinessMetaText(true, undefined)).toBe(
      "入力を変えたので変える前の結果です。",
    );
  });
});
