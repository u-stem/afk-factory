import { describe, expect, test } from "bun:test";

import { createRunControl, RunStopped } from "@/server/application/run-control";
import { RunFailure } from "@/server/application/run-work-item-context";
import {
  BRANCH,
  createFakeRunDesigns,
  createFakeRunRecordings,
  createFakeRunScreenshots,
  createFakeScreenshotFiles,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  captureScreens,
  dropOutdatedScreenshots,
  screenshotScriptFor,
  settleInterruptedScreenshots,
} from "@/server/application/run-work-item-screenshots";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { RunDesign } from "@/server/domain/design";
import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { RunRecording } from "@/server/domain/recording";
import type {
  RunScreenshots,
  ScreenshotReason,
} from "@/server/domain/screenshots";
import type { WorkItemKind } from "@/server/domain/work-item";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const MINUTE = 60_000;
const SCRIPT = "/data/runs/run-0/out/recording-script.ts";
const WRITTEN = "/data/runs/run-0/out/screenshots";
const FOLDER = "/data/runs/run-1/screenshots";
// 残す場所と、コマンドに書かせる場所の画像を消した跡。
const CLEARED = [`clear ${FOLDER}`, `ready ${WRITTEN}`];
// 書かせるフォルダを空にするまでと、書かれた画像を受け取るとき。
const EMPTIED = [...CLEARED, `prepare ${WRITTEN}`];
const TAKEN = `take ${WRITTEN} ${FOLDER}`;
const OTHER = "d".repeat(40);
const UI_FILES = ["src/server/a.ts", "src/client/a.tsx"];
const ALL_IMAGES = ["1-wide.png", "1-narrow.png", "2-wide.png", "2-narrow.png"];

const sectionsOf = (kinds: readonly DesignSectionKind[]) => ({
  impact: "The list.",
  sections: kinds.map((kind) => ({ kind, text: `About ${kind}` })),
});

// 流れの最初の実行が書いた、見本のある設計。人は、まだ承認していない。
const DESIGN: RunDesign = {
  runId: "run-0",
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
  details: sectionsOf(["screen"]),
  mockup: { outcome: "drawn", reason: null, assumptions: [] },
};

const BASE = {
  runId: "run-1",
  headSha: HEAD,
  mockupRunId: "run-0",
  mockupApproved: false,
  createdAt: NOW,
};
const STARTED: RunScreenshots = { ...BASE, state: "started" };
const CAPTURED: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "captured",
  reason: null,
  screens: [
    { name: "設定", wide: true, narrow: true },
    { name: "一覧", wide: true, narrow: true },
  ],
};
const PARTLY = [
  { name: "設定", wide: true, narrow: true },
  { name: "一覧", wide: false, narrow: true },
];
const partialFor = (reason: ScreenshotReason): RunScreenshots => ({
  ...BASE,
  state: "finished",
  outcome: "partial",
  reason,
  screens: PARTLY,
});
const failedFor = (reason: ScreenshotReason): RunScreenshots => ({
  ...BASE,
  state: "finished",
  outcome: "not_captured",
  reason,
  screens: null,
});
const RECORDED_DIRTY: RunRecording = {
  runId: "run-1",
  headSha: HEAD,
  createdAt: NOW,
  state: "finished",
  outcome: "recorded",
  reason: null,
  needsRestore: true,
};

type Options = {
  /** 設定の `recording`。省くと、撮る設定。 */
  readonly recording?: { run: string; screenshots?: boolean } | null;
  readonly kind?: WorkItemKind;
  /** 流れの設計。省くと、見本のある設計。null なら、ない。 */
  readonly design?: RunDesign | null;
  readonly timeLeft?: number;
  readonly script?: false;
  /** コマンドが書いた画面の名前。省くと、2つ。null なら、一覧がない。 */
  readonly names?: readonly string[] | null;
  /** コマンドが書いた、使える画像。省くと、すべて。 */
  readonly images?: readonly string[];
  readonly prepareThrows?: Error;
  readonly keepThrows?: Error;
  readonly result?: { ok: boolean; output: string; timedOut?: boolean } | Error;
  /** 作業のフォルダに、変更が残っている。 */
  readonly dirty?: boolean;
  readonly restoreThrows?: Error;
  /** コマンドの後、作業のフォルダを確かめる間に、利用者が止める。 */
  readonly stopsAfterCommand?: true;
  readonly initial?: readonly RunScreenshots[];
  readonly recordings?: readonly RunRecording[];
};

function setUp(options: Options = {}) {
  const events: string[] = [];
  const runs: { command: string; options: unknown }[] = [];
  const logged: string[] = [];
  const screenshots = createFakeRunScreenshots(options.initial);
  const recordings = createFakeRunRecordings(options.recordings);
  const control = createRunControl();
  const base = fakeContext(NOW);
  const design = options.design === undefined ? DESIGN : options.design;
  const recording =
    options.recording === undefined
      ? { run: "bun record", screenshots: true }
      : options.recording;
  const context = fakeContext(NOW, {
    // 「録画を残す」は切である。撮影は、それによらない。
    run: { ...base.run, continuesRunId: "run-0" },
    stop: control.begin("run-1"),
    item: { ...base.item, kind: options.kind ?? "feature" },
    usage: {
      ...base.usage,
      timeLeft: () => options.timeLeft ?? 100 * MINUTE,
      runCommand: async (command, given) => {
        events.push(`run while ${screenshots.rows()[0]?.state}`);
        runs.push({ command, options: given });
        if (options.result instanceof Error) throw options.result;
        return options.result ?? { ok: true, output: "" };
      },
    },
    config: {
      setup: [],
      checks: [{ name: "test", run: "bun test" }],
      ...(recording === null ? {} : { recording }),
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    deps: {
      runDesigns: createFakeRunDesigns(design === null ? [] : [design]),
      runScreenshots: screenshots,
      runRecordings: recordings,
      recordingFiles: {
        sizeOf: async (path) =>
          path === SCRIPT && options.script !== false ? 10 : undefined,
      },
      runOutputs: {
        prepare: async ({ written }) => {
          events.push(`ready ${written}`);
        },
        take: async ({ written, kept }) => {
          events.push(`take ${written} ${kept}`);
        },
      },
      screenshotFiles: {
        ...createFakeScreenshotFiles({
          ...(options.names === null
            ? {}
            : { names: options.names ?? ["設定", "一覧"] }),
          images: options.images ?? ALL_IMAGES,
        }),
        prepare: async (folder) => {
          events.push(`prepare ${folder}`);
          if (options.prepareThrows !== undefined) throw options.prepareThrows;
        },
        clear: async (folder) => {
          events.push(`clear ${folder}`);
        },
        keepOnly: async (_folder, names) => {
          events.push(`keep ${names.join(" ")}`);
          if (options.keepThrows !== undefined) throw options.keepThrows;
        },
      },
      git: {
        ...NO_GIT,
        currentBranch: async () => BRANCH,
        branchHead: async () => HEAD,
        isClean: async () => {
          if (options.stopsAfterCommand === true) control.stop("run-1");
          return options.dirty !== true;
        },
        restoreWorktree: async (_repository, _path, branch, sha) => {
          events.push(`restore ${branch} ${sha}`);
          if (options.restoreThrows !== undefined) throw options.restoreThrows;
        },
      },
      log: (message) => {
        logged.push(message);
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  return {
    context,
    capture: (files: readonly string[] = UI_FILES) =>
      captureScreens(context, HEAD, files),
    dropOutdated: () => dropOutdatedScreenshots(context, HEAD),
    settle: () => settleInterruptedScreenshots(context),
    script: () => screenshotScriptFor(context),
    screenshots,
    recordings,
    events,
    runs,
    logged,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

// 撮る条件のうち、頼む時点で分かるものを、1つずつ欠いたもの。
const DISABLED = [
  ["the config has no recording", { recording: null }],
  ["the config only records", { recording: { run: "bun record" } }],
  [
    "the config turns the screenshots off",
    { recording: { run: "bun record", screenshots: false } },
  ],
  ["the item is an initial setup", { kind: "setup" }],
  ["the item is an investigation", { kind: "investigation" }],
  ["the item is a review", { kind: "review" }],
  ["there is no design", { design: null }],
  [
    "the mockup could not be drawn",
    {
      design: { ...DESIGN, mockup: { outcome: "failed", reason: "no_mockup" } },
    },
  ],
  [
    "the design does not change the screen",
    { design: { ...DESIGN, details: sectionsOf(["data"]) } },
  ],
] as const satisfies readonly (readonly [string, Options])[];

describe("screenshotScriptFor", () => {
  test.each([["feature"], ["bug"], ["chore"]] as const)(
    "gives the script of the run that owns the worktree for a %s",
    (kind) => {
      expect(setUp({ kind }).script()).toBe(SCRIPT);
    },
  );

  test.each(DISABLED)("gives nothing when %s", (_case, options) => {
    expect(setUp(options).script()).toBeUndefined();
  });
});

describe("captureScreens", () => {
  test.each(DISABLED)("does nothing when %s", async (_case, options) => {
    const world = setUp(options);

    await world.capture();

    expect([world.events, world.screenshots.saved()]).toEqual([[], []]);
  });

  test("does nothing when the change has no UI code", async () => {
    const world = setUp();

    await world.capture(["src/server/a.ts", "src/client/a.test.tsx"]);

    expect([world.events, world.screenshots.saved()]).toEqual([[], []]);
  });

  test("empties the folder, writes a started record, runs, and keeps the images", async () => {
    const world = setUp();

    await world.capture();

    expect([world.events, world.screenshots.saved(), world.logged]).toEqual([
      [...EMPTIED, "run while started", TAKEN, `keep ${ALL_IMAGES.join(" ")}`],
      [STARTED, CAPTURED],
      [],
    ]);
  });

  test("gives the command three minutes, the script and the folder, and no path of a video", async () => {
    const world = setUp();

    await world.capture();

    expect(world.runs).toEqual([
      {
        command: "bun record",
        options: {
          timeoutMs: 3 * MINUTE,
          env: { AFK_RECORDING_SCRIPT: SCRIPT, AFK_SCREENSHOTS_DIR: WRITTEN },
        },
      },
    ]);
  });

  test("records that a person approved the design of the mockup", async () => {
    const world = setUp({ design: { ...DESIGN, approvedDigest: "digest" } });

    await world.capture();

    expect(world.screenshots.rows()).toEqual([
      { ...CAPTURED, mockupApproved: true },
    ]);
  });

  test("records the mockup of the parent for a sub-item", async () => {
    const world = setUp({ design: null });
    const child = createFakeSplitChild({ run: world.context.run });
    const parent = child.deps.runDesigns.findByRun("parent-run");
    if (parent === undefined) throw new Error("The parent has no design");
    const deps = {
      ...world.context.deps,
      ...child.deps,
      runDesigns: createFakeRunDesigns([
        {
          ...parent,
          details: sectionsOf(["screen"]),
          mockup: { outcome: "drawn", reason: null, assumptions: [] },
          split: {
            noSplitReason: "",
            children:
              parent.split?.children.map((one) => ({
                ...one,
                sections: ["screen"],
              })) ?? [],
          },
        },
      ]),
    };

    await captureScreens({ ...world.context, deps }, HEAD, UI_FILES);

    expect(world.screenshots.rows()).toEqual([
      { ...CAPTURED, mockupRunId: "parent-run", mockupApproved: true },
    ]);
  });

  test.each([
    ["no time is left", { timeLeft: 0 }, "time_short"],
    ["there is no script", { script: false }, "no_script"],
    [
      "the old images cannot be removed",
      { prepareThrows: new Error("EACCES") },
      "no_images",
    ],
    [
      "the recording left changes that cannot be removed",
      {
        recordings: [RECORDED_DIRTY],
        dirty: true,
        restoreThrows: new Error("locked"),
      },
      "not_restored",
    ],
  ] as const)(
    "does not run the command and records why when %s",
    async (_case, options, reason) => {
      const world = setUp(options);

      await world.capture();

      expect([
        world.runs,
        world.screenshots.saved(),
        world.events.slice(-2),
        world.logged.at(-1),
      ]).toEqual([
        [],
        [failedFor(reason)],
        CLEARED,
        `The screenshots of run run-1 are not_captured: reason=${reason}`,
      ]);
    },
  );

  test("puts back what the recording left before it runs the command", async () => {
    const world = setUp({ recordings: [RECORDED_DIRTY], dirty: true });

    await world.capture();

    expect([
      world.events.slice(0, 5),
      world.recordings.rows(),
      world.screenshots.rows(),
    ]).toEqual([
      [`restore ${BRANCH} ${HEAD}`, ...EMPTIED, "run while started"],
      [{ ...RECORDED_DIRTY, needsRestore: false }],
      [CAPTURED],
    ]);
  });

  const FAILURES = [
    ["failed", { result: { ok: false, output: "secret" } }, "command_failed"],
    [
      "ran for three minutes",
      { result: { ok: false, output: "", timedOut: true } },
      "timed_out",
    ],
    [
      "ran until the run had no time left",
      {
        timeLeft: 2 * MINUTE,
        result: { ok: false, output: "", timedOut: true },
      },
      "time_short",
    ],
    [
      "used up the time of the run",
      { result: new RunFailure("time_exceeded", "used up") },
      "time_short",
    ],
    [
      "lost its sandbox",
      { result: new RunFailure("sandbox_failed", "no daemon") },
      "command_failed",
    ],
  ] as const satisfies readonly (readonly [
    string,
    Options,
    ScreenshotReason,
  ])[];
  const SOME_IMAGES = ["1-wide.png", "1-narrow.png", "2-narrow.png"];

  test.each([
    ...FAILURES,
    ["left out an image", {}, "missing_images"] as const,
  ])(
    "keeps the images that are whole when the command %s",
    async (_case, options, reason) => {
      const world = setUp({ ...options, images: SOME_IMAGES });

      await world.capture();

      expect([
        world.screenshots.rows(),
        world.events.at(-1),
        world.logged,
      ]).toEqual([
        [partialFor(reason)],
        `keep ${SOME_IMAGES.join(" ")}`,
        [`The screenshots of run run-1 are partial: reason=${reason}`],
      ]);
    },
  );

  test.each([
    ...FAILURES,
    ["wrote no image", {}, "no_images"] as const,
    ["wrote no list", { names: null, images: ALL_IMAGES }, "no_list"] as const,
    [
      "wrote a list with the same name twice",
      { names: ["設定", "設定"], images: ALL_IMAGES },
      "no_list",
    ] as const,
  ])(
    "removes the folder when no image is left and the command %s",
    async (_case, options, reason) => {
      const world = setUp({ images: [], ...options });

      await world.capture();

      expect([world.screenshots.rows(), world.events.slice(-2)]).toEqual([
        [failedFor(reason)],
        CLEARED,
      ]);
    },
  );

  test("puts the worktree back before it looks at the images", async () => {
    const world = setUp({ dirty: true });

    await world.capture();

    expect([world.events.slice(4), world.screenshots.rows()]).toEqual([
      [`restore ${BRANCH} ${HEAD}`, TAKEN, `keep ${ALL_IMAGES.join(" ")}`],
      [CAPTURED],
    ]);
  });

  test("keeps the images when the worktree cannot be put back", async () => {
    const world = setUp({ dirty: true, restoreThrows: new Error("locked") });

    await world.capture();

    expect(world.screenshots.rows()).toEqual([
      { ...CAPTURED, needsRestore: true },
    ]);
  });

  test("keeps the result when the other files cannot be removed", async () => {
    const world = setUp({ keepThrows: new Error("EACCES") });

    await world.capture();

    expect([world.screenshots.rows(), world.logged]).toEqual([
      [CAPTURED],
      ["Failed to clear the screenshots of run run-1: Error: EACCES"],
    ]);
  });

  test.each([
    ["a pause", new RunStopped()],
    ["another failure", new RunFailure("agent_error", "x")],
  ])("lets %s through and keeps the started record", async (_case, error) => {
    const world = setUp({ result: error });

    const caught = await thrown(world.capture());

    expect([caught, world.screenshots.rows()]).toEqual([error, [STARTED]]);
  });

  test("keeps the started record when the user stops the run after the command", async () => {
    const world = setUp({ stopsAfterCommand: true });

    const caught = await thrown(world.capture());

    expect([caught, world.screenshots.rows()]).toEqual([
      new RunStopped(),
      [STARTED],
    ]);
  });

  test.each([
    ["all the images", CAPTURED],
    ["some of the images", partialFor("missing_images")],
    ["no images", failedFor("command_failed")],
  ])(
    "does not run again on the commit that left %s",
    async (_case, earlier) => {
      const world = setUp({ initial: [earlier] });

      await world.capture();

      expect([world.events, world.screenshots.rows()]).toEqual([[], [earlier]]);
    },
  );

  test("replaces the images of an older commit", async () => {
    const world = setUp({ initial: [{ ...CAPTURED, headSha: OTHER }] });

    await world.capture();

    expect([world.events.slice(0, 3), world.screenshots.rows()]).toEqual([
      EMPTIED,
      [CAPTURED],
    ]);
  });

  test("removes the images of an older commit when no UI code is left", async () => {
    const world = setUp({ initial: [{ ...CAPTURED, headSha: OTHER }] });

    await world.capture(["src/server/a.ts"]);

    expect([world.events, world.screenshots.rows()]).toEqual([CLEARED, []]);
  });
});

describe("dropOutdatedScreenshots", () => {
  test("drops the record and the images of an older commit", async () => {
    const world = setUp({ initial: [{ ...CAPTURED, headSha: OTHER }] });

    await world.dropOutdated();

    expect([world.events, world.screenshots.rows()]).toEqual([CLEARED, []]);
  });

  test.each([
    ["there is no record", []],
    ["the record is of the same commit", [CAPTURED]],
  ])("does nothing when %s", async (_case, initial) => {
    const world = setUp({ initial });

    await world.dropOutdated();

    expect([world.events, world.screenshots.rows()]).toEqual([[], initial]);
  });
});

describe("settleInterruptedScreenshots", () => {
  test("puts the worktree back, and then drops the images and the record", async () => {
    const world = setUp({ initial: [STARTED], dirty: true });

    await world.settle();

    expect([world.events, world.screenshots.rows()]).toEqual([
      [`restore ${BRANCH} ${HEAD}`, ...CLEARED],
      [],
    ]);
  });

  test("puts the worktree back and keeps the images when an earlier flow could not", async () => {
    const world = setUp({
      initial: [{ ...CAPTURED, needsRestore: true }],
      dirty: true,
    });

    await world.settle();

    expect([world.events, world.screenshots.rows()]).toEqual([
      [`restore ${BRANCH} ${HEAD}`],
      [{ ...CAPTURED, needsRestore: false }],
    ]);
  });

  test("fails and keeps the record when the worktree cannot be put back", async () => {
    const world = setUp({
      initial: [STARTED],
      dirty: true,
      restoreThrows: new Error("locked"),
    });

    const caught = await thrown(world.settle());

    expect([caught, world.screenshots.rows()]).toEqual([
      new RunFailure(
        "publish_failed",
        "could not put the branch back to the verified commit after the screenshot command",
      ),
      [STARTED],
    ]);
  });

  test.each([
    ["there is no record", []],
    ["the record is finished", [CAPTURED]],
  ])("does nothing when %s", async (_case, initial) => {
    const world = setUp({ initial, dirty: true });

    await world.settle();

    expect([world.events, world.screenshots.rows()]).toEqual([[], initial]);
  });
});
