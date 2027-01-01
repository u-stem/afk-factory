import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import type { ScreenshotFiles } from "@/server/application/ports/screenshot-files";
import { runOutputOf, screenshotsPath } from "@/server/application/run-paths";
import {
  BRANCH,
  createFakeRunDesigns,
  createFakeRunScreenshots,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  captureScreens,
  settleInterruptedScreenshots,
} from "@/server/application/run-work-item-screenshots";
import { pngOf } from "@/server/domain/screenshots.test-support";
import { createRunOutputs } from "@/server/infrastructure/run-outputs";
import { createScreenshotFiles } from "@/server/infrastructure/screenshot-files";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const IMAGES = ["1-narrow.png", "1-wide.png"];
const CAPTURED = {
  outcome: "captured",
  reason: null,
  screens: [{ name: "設定", wide: true, narrow: true }],
};
const NO_IMAGES = {
  outcome: "not_captured",
  reason: "no_images",
  screens: null,
};

let root: string;
let folder: string;
// コマンドに書かせるフォルダ。
let written: string;
let outside: string;
// 書き込めなくしたフォルダ。後片づけの前に戻す。
let locked: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "capture-screens-"));
  outside = join(root, "outside");
  mkdirSync(outside);
  locked = [];
});

afterEach(() => {
  // 書かせるフォルダに作ったものは、画像と一緒に、残すフォルダへ移っていることがある。
  for (const path of locked) {
    for (const place of [path, join(folder, basename(path))]) {
      if (existsSync(place)) chmodSync(place, 0o700);
    }
  }
  rmSync(root, { recursive: true, force: true });
});

// 中のファイルを消せないフォルダを作る。
function lockFolder(path: string) {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "file"), "");
  chmodSync(path, 0o500);
  locked.push(path);
}

// 本物のフォルダに画像を2枚書くコマンドで、撮る。`leave` は、コマンドが画像のほかに残すもの。
function setUp(
  options: {
    readonly leave?: () => void;
    readonly keepOnly?: (
      files: ScreenshotFiles,
      ...given: Parameters<ScreenshotFiles["keepOnly"]>
    ) => Promise<void>;
  } = {},
) {
  const screenshots = createFakeRunScreenshots();
  const logged: string[] = [];
  const files = createScreenshotFiles();
  const base = fakeContext(NOW);
  const dirs = { ...base.deps.dirs, data: root, runs: join(root, "runs") };
  const images = runOutputOf(dirs, base.run, screenshotsPath);
  folder = images.kept;
  written = images.written;
  mkdirSync(join(folder, ".."), { recursive: true });
  const { keepOnly } = options;
  const context = fakeContext(NOW, {
    usage: {
      ...base.usage,
      timeLeft: () => 60 * 60_000,
      runCommand: async () => {
        writeFileSync(
          join(written, "screens.json"),
          JSON.stringify({ screens: [{ name: "設定" }] }),
        );
        for (const name of IMAGES) {
          writeFileSync(join(written, name), pngOf(1280, 800));
        }
        options.leave?.();
        return { ok: true, output: "" };
      },
    },
    config: {
      setup: [],
      checks: [],
      recording: { run: "bun record", screenshots: true },
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    deps: {
      dirs,
      runDesigns: createFakeRunDesigns([
        {
          runId: base.run.id,
          digest: "digest",
          costUsd: 1,
          activeMs: 1000,
          approvedAt: null,
          approvedDigest: null,
          approvedEntry: null,
          createdAt: NOW,
          summary: "Add a box",
          approach: "Do it.",
          files: [],
          openQuestions: [],
          details: {
            impact: "The list.",
            sections: [{ kind: "screen", text: "Add a box." }],
          },
          mockup: { outcome: "drawn", reason: null, assumptions: [] },
        },
      ]),
      runScreenshots: screenshots,
      recordingFiles: { sizeOf: async () => 10 },
      runOutputs: createRunOutputs(() => {}),
      screenshotFiles:
        keepOnly === undefined
          ? files
          : { ...files, keepOnly: (...given) => keepOnly(files, ...given) },
      git: {
        ...NO_GIT,
        currentBranch: async () => BRANCH,
        branchHead: async () => HEAD,
        isClean: async () => true,
      },
      log: () => {},
      logError: (message) => {
        logged.push(message);
      },
    },
  });
  return {
    capture: () => captureScreens(context, HEAD, ["src/client/a.tsx"]),
    settle: () => settleInterruptedScreenshots(context),
    start: () =>
      screenshots.save({
        runId: base.run.id,
        headSha: HEAD,
        mockupRunId: base.run.id,
        mockupApproved: false,
        createdAt: NOW,
        state: "started",
      }),
    screenshots,
    logged,
  };
}

describe("captureScreens with real files", () => {
  test("leaves only the images", async () => {
    const world = setUp({
      leave: () => writeFileSync(join(written, "1-wide.png.partial"), "half"),
    });

    await world.capture();

    expect([
      world.screenshots.rows(),
      readdirSync(folder).toSorted(),
      world.logged,
    ]).toEqual([[expect.objectContaining(CAPTURED)], IMAGES, []]);
  });

  test("keeps the images when the command left a folder that cannot be removed", async () => {
    const world = setUp({ leave: () => lockFolder(join(written, "cache")) });

    await world.capture();

    expect([
      world.screenshots.rows(),
      readdirSync(folder).toSorted(),
      world.logged.length,
    ]).toEqual([[expect.objectContaining(CAPTURED)], [...IMAGES, "cache"], 1]);
  });

  test("records no images when the folder becomes a link after the images were checked", async () => {
    writeFileSync(join(outside, "other"), "keep");
    const world = setUp({
      keepOnly: async (files, ...given) => {
        rmSync(folder, { recursive: true });
        symlinkSync(outside, folder);
        await files.keepOnly(...given);
      },
    });

    await world.capture();

    expect([
      world.screenshots.rows(),
      existsSync(folder),
      readdirSync(outside),
    ]).toEqual([[expect.objectContaining(NO_IMAGES)], false, ["other"]]);
  });

  test("records no images when they cannot be put back", async () => {
    const world = setUp({
      leave: () => {
        for (let index = 0; index < 300; index += 1) {
          writeFileSync(join(written, `other-${index}`), "");
        }
      },
      // 画像を移して選ぶ間に、残ったコマンドが、元の場所に、消せないフォルダを作る。
      keepOnly: async (files, ...given) => {
        const keeping = files.keepOnly(...given);
        // 失敗は、下の await で受ける。待つ間に、受け手のない失敗にしない。
        keeping.catch(() => {});
        while (existsSync(folder)) await Bun.sleep(0);
        lockFolder(join(folder, "cache"));
        await keeping;
      },
    });

    await world.capture();

    expect([
      world.screenshots.rows(),
      readdirSync(folder),
      world.logged.length > 0,
    ]).toEqual([[expect.objectContaining(NO_IMAGES)], ["cache"], true]);
  });
});

describe("settleInterruptedScreenshots with real files", () => {
  test("removes the images that the command had written so far", async () => {
    const world = setUp();
    world.start();
    mkdirSync(written, { recursive: true });
    writeFileSync(join(written, "1-wide.png"), "half");

    await world.settle();

    expect([world.screenshots.rows(), existsSync(written)]).toEqual([
      [],
      false,
    ]);
  });
});
