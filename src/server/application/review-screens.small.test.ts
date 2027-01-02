import { describe, expect, test } from "bun:test";

import {
  type ReviewScreens,
  reviewScreensLines,
  reviewScreensPart,
  writeReviewScreens,
} from "@/server/application/review-screens";
import {
  createFakeRunImages,
  createFakeScreenshotFiles,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { RunScreenshots } from "@/server/domain/screenshots";

const AT = new Date("2026-12-31T00:00:00.000Z");
const HEAD = "a".repeat(40);
const LIST = "タスクの一覧";
const DIALOG = "タスクの追加";

const BASE = {
  runId: "run-origin",
  headSha: HEAD,
  mockupRunId: "run-design",
  mockupApproved: true,
  createdAt: AT,
} as const;
const PARTIAL: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "partial",
  reason: "missing_images",
  screens: [
    { name: LIST, wide: true, narrow: true },
    { name: DIALOG, wide: true, narrow: false },
  ],
};
const WRITTEN: ReviewScreens = {
  images: [
    { path: "/r/images/screens/1-wide.png", name: LIST, width: "wide" },
    { path: "/r/images/screens/1-narrow.png", name: LIST, width: "narrow" },
  ],
};

async function write(
  record: RunScreenshots | undefined,
  options: {
    readonly headSha?: string;
    readonly images?: readonly string[];
    readonly broken?: boolean;
  } = {},
) {
  const { deps: images, files } = createFakeRunImages({});
  const errors: string[] = [];
  const context = fakeContext(AT);
  const screens = await writeReviewScreens(
    {
      ...context,
      deps: {
        ...context.deps,
        dirs: { ...context.deps.dirs, runs: "/data/runs" },
        ...images,
        ...(options.broken === true && {
          imageFiles: {
            ...images.imageFiles,
            write: async () => {
              throw new Error("the disk is full");
            },
          },
        }),
        screenshotFiles: createFakeScreenshotFiles({
          images: options.images ?? [
            "1-wide.png",
            "1-narrow.png",
            "2-wide.png",
          ],
        }),
        logError: (message) => errors.push(message),
      },
    },
    record,
    options.headSha ?? HEAD,
  );
  return { screens, files: [...files.keys()], errors, runId: context.run.id };
}

describe("the captured screens that a review reads", () => {
  test("are copied into the folder of the review, with their names and widths", async () => {
    const { screens, files, runId } = await write(PARTIAL);

    const folder = `/data/runs/${runId}/images/screens`;
    expect(screens).toEqual({
      images: [
        { path: `${folder}/1-wide.png`, name: LIST, width: "wide" },
        { path: `${folder}/1-narrow.png`, name: LIST, width: "narrow" },
        { path: `${folder}/2-wide.png`, name: DIALOG, width: "wide" },
      ],
    });
    expect(files).toEqual([
      `${folder}/1-wide.png`,
      `${folder}/1-narrow.png`,
      `${folder}/2-wide.png`,
    ]);
  });

  // 修正の後も、読むのは PR を作った実行の記録なので、古いコミットのままである。直した所を、直っていないと読ませない。
  test("are left out when they show another commit", async () => {
    expect((await write(PARTIAL, { headSha: "b".repeat(40) })).screens).toBe(
      undefined,
    );
  });

  test.each<[string, RunScreenshots | undefined]>([
    ["there is no record", undefined],
    ["the command has not ended", { ...BASE, state: "started" }],
    [
      "nothing was captured",
      {
        ...BASE,
        state: "finished",
        outcome: "not_captured",
        reason: "timed_out",
        screens: null,
      },
    ],
  ])("are left out when %s", async (_case, record) => {
    expect((await write(record)).screens).toBeUndefined();
  });

  test("leave out an image that is gone or unusable", async () => {
    const { screens } = await write(PARTIAL, { images: ["1-narrow.png"] });

    expect(screens?.images.map(({ width }) => width)).toEqual(["narrow"]);
  });

  test("do not stop the review when they cannot be copied", async () => {
    const { screens, errors } = await write(PARTIAL, { broken: true });

    expect([screens, errors.length]).toEqual([undefined, 1]);
  });
});

describe("the lines on the captured screens", () => {
  test("are not there without images", () => {
    expect(reviewScreensLines(undefined, "n1")).toEqual([]);
  });

  test("ask for the differences from the mockup, and for what the reader does not need", () => {
    const text = reviewScreensLines(WRITTEN, "n1").join("\n");

    expect(text).toContain("<captured-screens-n1>");
    expect(text).toContain("崩れていないことだけで終えず");
    expect(text).toContain("見本の「後」と違う所");
    expect(text).toContain("初めて使う人");
  });

  // 画面の名前は、エージェントが書いた文である。
  test("keep the names of the screens inside the delimiters, next to the files", () => {
    expect(reviewScreensPart(WRITTEN)).toEqual({
      label: "captured-screens",
      text: [
        `/r/images/screens/1-wide.png: ${LIST}（広い幅）`,
        `/r/images/screens/1-narrow.png: ${LIST}（狭い幅）`,
      ].join("\n"),
    });
    expect(reviewScreensLines(WRITTEN, "n1").join("\n")).not.toContain(LIST);
  });
});
