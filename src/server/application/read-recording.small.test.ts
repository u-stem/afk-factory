import { describe, expect, test } from "bun:test";

import { createReadRecording } from "@/server/application/read-recording";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { RunRecording } from "@/server/domain/recording";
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
const BASE = { runId: "run-1", headSha: "a".repeat(40), createdAt: AT };
const RECORDED: RunRecording = {
  ...BASE,
  state: "finished",
  outcome: "recorded",
  reason: null,
};

// 録画を読み、開いたパスと、返った中身を返す。録画のファイルは、いつもある。
async function read(
  options: {
    readonly item?: WorkItem | undefined;
    readonly run?: typeof RUN | undefined;
    readonly recording?: RunRecording | undefined;
  } = {},
) {
  // 展開は、`undefined` を明示したタスクも上書きする。タスクや実行がない場合を渡すため。
  const given = { item: ITEM, run: RUN, recording: RECORDED, ...options };
  const opened: string[] = [];
  const video = await createReadRecording({
    workItems: { findById: () => given.item },
    runs: { findById: () => given.run },
    runRecordings: { findByRun: () => given.recording },
    videos: {
      open: async (path) => {
        opened.push(path);
        return new Blob(["video"]).stream();
      },
    },
    dirs: { runs: "/data/runs" },
  })("item-1", "run-1");
  return {
    opened,
    text: video === undefined ? undefined : await new Response(video).text(),
  };
}

describe("createReadRecording", () => {
  test("returns the recording in the folder of the run", async () => {
    expect(await read()).toEqual({
      opened: ["/data/runs/run-1/recording.webm"],
      text: "video",
    });
  });

  test.each([
    ["no work item", { item: undefined }],
    ["no run", { run: undefined }],
    ["a run of another work item", { run: { ...RUN, workItemId: "item-2" } }],
    ["no record", { recording: undefined }],
    ["a record in progress", { recording: { ...BASE, state: "started" } }],
    [
      "a record without a video",
      {
        recording: {
          ...BASE,
          state: "finished",
          outcome: "not_recorded",
          reason: "timed_out",
        },
      },
    ],
  ] as const)("opens nothing for %s", async (_case, options) => {
    expect(await read(options)).toEqual({ opened: [], text: undefined });
  });
});
