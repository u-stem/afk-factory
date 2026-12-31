import { describe, expect, test } from "bun:test";

import { createReadDesignMockup } from "@/server/application/read-design-mockup";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { DesignMockup } from "@/server/domain/design-mockup";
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
  status: "paused",
  createdAt: AT,
  updatedAt: AT,
  position: 0,
  effectiveProductId: null,
};
const RUN = createRunFixture(AT)({ id: "run-1", workItemId: "item-1" });
const BASE = { runId: "run-1", costUsd: 0.4, activeMs: 1000, createdAt: AT };
const DRAWN: DesignMockup = {
  ...BASE,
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
    readonly mockup?: DesignMockup | undefined;
  } = {},
) {
  // 展開は、`undefined` を明示した項目も上書きする。タスクや実行がない場合を渡すため。
  const given = { item: ITEM, run: RUN, mockup: DRAWN, ...options };
  return createReadDesignMockup({
    workItems: { findById: () => given.item },
    runs: { findById: () => given.run },
    designMockups: { findByRun: () => given.mockup },
  })("item-1", "run-1");
}

describe("createReadDesignMockup", () => {
  test("returns only the HTML of the mockup of the run", () => {
    expect(read()).toEqual({ html: "<p>Hi</p>" });
  });

  test.each<[string, Parameters<typeof read>[0]]>([
    ["an item that does not exist", { item: undefined }],
    ["a run that does not exist", { run: undefined }],
    ["a run of another item", { run: { ...RUN, workItemId: "item-2" } }],
    ["a run without a mockup", { mockup: undefined }],
    [
      "a mockup that could not be made",
      { mockup: { ...BASE, outcome: "failed", reason: "no_mockup" } },
    ],
  ])("returns nothing for %s", (_name, options) => {
    expect(read(options)).toBeUndefined();
  });
});
