import { describe, expect, test } from "bun:test";

import { createReadScreenshotMockup } from "@/server/application/read-screenshot-mockup";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { DesignMockup } from "@/server/domain/design-mockup";
import type { RunScreenshots } from "@/server/domain/screenshots";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-25T00:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "in_review",
  createdAt: AT,
  updatedAt: AT,
  position: 0,
  effectiveProductId: null,
};
const RUN = createRunFixture(AT)({ id: "run-1", workItemId: "item-1" });
const BASE = {
  runId: "run-1",
  headSha: "a".repeat(40),
  mockupRunId: "run-of-the-parent",
  mockupApproved: true,
  createdAt: AT,
} as const;
const CAPTURED: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "captured",
  reason: null,
  screens: [{ name: "設定", wide: true, narrow: true }],
};
const MOCKUP_BASE = {
  runId: "run-of-the-parent",
  costUsd: 0.4,
  activeMs: 1000,
  createdAt: AT,
};
const DRAWN: DesignMockup = {
  ...MOCKUP_BASE,
  outcome: "drawn",
  reason: null,
  html: "<p>Hi</p>",
  assumptions: [],
  openPoints: [],
};

function read(
  options: {
    readonly item?: WorkItem | undefined;
    readonly run?: typeof RUN | undefined;
    readonly record?: RunScreenshots | undefined;
    readonly mockup?: DesignMockup | undefined;
  } = {},
) {
  // 展開は、`undefined` を明示した項目も上書きする。タスクや実行がない場合を渡すため。
  const given = {
    item: ITEM,
    run: RUN,
    record: CAPTURED,
    mockup: DRAWN,
    ...options,
  };
  return createReadScreenshotMockup({
    workItems: { findById: () => given.item },
    runs: { findById: () => given.run },
    runScreenshots: { findByRun: () => given.record },
    designMockups: {
      findByRun: (runId) =>
        given.mockup?.runId === runId ? given.mockup : undefined,
    },
  })("item-1", "run-1");
}

describe("createReadScreenshotMockup", () => {
  test("returns the HTML of the mockup that the record points to", () => {
    expect(read()).toEqual({ html: "<p>Hi</p>" });
  });

  test.each<[string, Parameters<typeof read>[0]]>([
    ["an item that does not exist", { item: undefined }],
    ["a run that does not exist", { run: undefined }],
    ["a run of another item", { run: { ...RUN, workItemId: "item-2" } }],
    ["a run without a record", { record: undefined }],
    ["a record in progress", { record: { ...BASE, state: "started" } }],
    ["a mockup that is gone", { mockup: undefined }],
    [
      "a mockup that could not be made",
      { mockup: { ...MOCKUP_BASE, outcome: "failed", reason: "no_mockup" } },
    ],
  ])("returns nothing for %s", (_name, options) => {
    expect(read(options)).toBeUndefined();
  });
});
