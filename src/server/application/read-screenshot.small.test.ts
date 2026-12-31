import { describe, expect, test } from "bun:test";

import { createReadScreenshot } from "@/server/application/read-screenshot";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { RunScreenshots } from "@/server/domain/screenshots";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-04T00:00:00.000Z");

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
  mockupRunId: "run-1",
  mockupApproved: true,
  createdAt: AT,
} as const;
const PARTIAL: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "partial",
  reason: "missing_images",
  screens: [
    { name: "一覧", wide: true, narrow: false },
    { name: "設定", wide: true, narrow: true },
  ],
};
const IMAGE = new Uint8Array([1, 2]);

// 画像を読み、読んだファイルと、返った中身を返す。画像のファイルは、いつもある。
async function read(
  options: {
    readonly item?: WorkItem | undefined;
    readonly run?: typeof RUN | undefined;
    readonly record?: RunScreenshots | undefined;
    readonly at?: readonly [number, "wide" | "narrow"];
  } = {},
) {
  // 展開は、`undefined` を明示したタスクも上書きする。タスクや実行がない場合を渡すため。
  const given = {
    item: ITEM,
    run: RUN,
    record: PARTIAL,
    at: [2, "narrow"] as const,
    ...options,
  };
  const opened: string[] = [];
  const image = await createReadScreenshot({
    workItems: { findById: () => given.item },
    runs: { findById: () => given.run },
    runScreenshots: { findByRun: () => given.record },
    screenshotFiles: {
      readImage: async (folder, name) => {
        opened.push(`${folder}/${name}`);
        return IMAGE;
      },
    },
    dirs: { runs: "/data/runs" },
  })("item-1", "run-1", ...given.at);
  return { opened, image };
}

describe("createReadScreenshot", () => {
  test("returns the image by its number and its width", async () => {
    expect(await read()).toEqual({
      opened: ["/data/runs/run-1/screenshots/2-narrow.png"],
      image: IMAGE,
    });
  });

  test.each<[string, Parameters<typeof read>[0]]>([
    ["no work item", { item: undefined }],
    ["no run", { run: undefined }],
    ["a run of another work item", { run: { ...RUN, workItemId: "item-2" } }],
    ["no record", { record: undefined }],
    ["a record in progress", { record: { ...BASE, state: "started" } }],
    [
      "a record without images",
      {
        record: {
          ...BASE,
          state: "finished",
          outcome: "not_captured",
          reason: "timed_out",
          screens: null,
        },
      },
    ],
    ["a width that the record does not have", { at: [1, "narrow"] }],
    ["a screen that the record does not have", { at: [3, "wide"] }],
  ])("opens nothing for %s", async (_case, options) => {
    expect(await read(options)).toEqual({ opened: [], image: undefined });
  });
});
