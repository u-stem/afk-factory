import { describe, expect, test } from "bun:test";

import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  postCaptureComment,
  prepareCaptureComment,
  revisionScreenScriptFor,
} from "@/server/application/run-work-item-capture-comment";
import {
  createFakeRunDesigns,
  createFakeRunRecordings,
  createFakeRunScreenshots,
  createFakeScreenshotFiles,
  fakeContext,
  HEAD,
} from "@/server/application/run-work-item-context.test-support";
import { captureCommentMarker } from "@/server/domain/capture-comment";
import type { RunRecording } from "@/server/domain/recording";
import type { RunScreenshots } from "@/server/domain/screenshots";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const OTHER = "d".repeat(40);
const PUSHED = "e".repeat(40);
const SCRIPT = "/data/runs/run-1/out/recording-script.ts";

const SHOTS: RunScreenshots = {
  runId: "run-1",
  headSha: HEAD,
  mockupRunId: "run-1",
  mockupApproved: false,
  createdAt: NOW,
  state: "finished",
  outcome: "partial",
  reason: "missing_images",
  screens: [{ name: "設定", wide: true, narrow: false }],
};
const NO_SHOTS: RunScreenshots = {
  ...SHOTS,
  state: "finished",
  outcome: "not_captured",
  reason: "no_script",
  screens: null,
};
const VIDEO: RunRecording = {
  runId: "run-1",
  headSha: HEAD,
  createdAt: NOW,
  state: "finished",
  outcome: "recorded",
  reason: null,
};
const NO_VIDEO: RunRecording = {
  ...VIDEO,
  state: "finished",
  outcome: "not_recorded",
  reason: "no_script",
};

type Posted = Parameters<PullRequestHost["commentWithFiles"]>[0];

type Options = {
  readonly comment?: boolean;
  readonly noConfig?: true;
  readonly shots?: RunScreenshots;
  readonly video?: RunRecording;
  readonly scan?: LeakScanner["scanText"];
  readonly answer?: { ok: boolean; detail: string };
};

function setUp(options: Options = {}) {
  const posted: Posted[] = [];
  const scanned: string[] = [];
  const logged: string[] = [];
  const base = fakeContext(NOW);
  const control = createRunControl();
  const context = fakeContext(NOW, {
    stop: control.begin("run-1"),
    config:
      options.noConfig === true
        ? null
        : {
            setup: [],
            checks: [{ name: "test", run: "bun test" }],
            recording: {
              run: "bun record",
              screenshots: true,
              comment: options.comment ?? true,
            },
            prTemplate: null,
            protectedPaths: [],
            workflowChanges: "hold",
          },
    deps: {
      log: (message) => {
        logged.push(message);
      },
      runScreenshots: createFakeRunScreenshots(
        options.shots === undefined ? [] : [options.shots],
      ),
      runRecordings: createFakeRunRecordings(
        options.video === undefined ? [] : [options.video],
      ),
      screenshotFiles: {
        ...createFakeScreenshotFiles({}),
        readImage: async (folder, name) =>
          new TextEncoder().encode(`${folder}/${name}`),
      },
      recordingVideos: {
        open: async (path) => new Response(path).body ?? undefined,
      },
      leaks: {
        ...base.deps.leaks,
        scanText: async (input) => {
          scanned.push(input.body);
          return options.scan?.(input) ?? { kind: "clean" };
        },
      },
      pullRequests: {
        ...base.deps.pullRequests,
        commentWithFiles: async (input) => {
          posted.push(input);
          return options.answer ?? { ok: true, detail: "" };
        },
      },
    },
  });
  return {
    control,
    logged,
    posted,
    scanned,
    prepare: () => prepareCaptureComment(context, HEAD),
    post: async () =>
      postCaptureComment(context, await prepareCaptureComment(context, HEAD), {
        number: 7,
        sha: PUSHED,
      }),
  };
}

describe("prepareCaptureComment", () => {
  test.each<[string, Options]>([
    [
      "the config does not ask for it",
      { comment: false, shots: SHOTS, video: VIDEO },
    ],
    ["there is no config", { noConfig: true, shots: SHOTS, video: VIDEO }],
    ["nothing was recorded or captured", {}],
    ["both failed", { shots: NO_SHOTS, video: NO_VIDEO }],
    [
      "both are of another commit",
      {
        shots: { ...SHOTS, headSha: OTHER },
        video: { ...VIDEO, headSha: OTHER },
      },
    ],
    [
      "both stopped on the way",
      {
        shots: {
          runId: "run-1",
          headSha: HEAD,
          mockupRunId: "run-1",
          mockupApproved: false,
          createdAt: NOW,
          state: "started",
        },
        video: {
          runId: "run-1",
          headSha: HEAD,
          createdAt: NOW,
          state: "started",
        },
      },
    ],
  ])("has nothing to post when %s", async (_case, options) => {
    const world = setUp(options);

    expect([await world.prepare(), world.scanned]).toEqual([undefined, []]);
  });

  test.each<[string, NonNullable<Options["scan"]>]>([
    ["has a secret", async () => ({ kind: "found", findings: [] })],
    [
      "could not be scanned",
      async () => ({ kind: "failed", detail: "no scanner" }),
    ],
  ])("leaves out the names when the text %s", async (_case, scan) => {
    const world = setUp({ shots: SHOTS, scan });

    const prepared = await world.prepare();

    expect(world.scanned).toEqual(["設定"]);
    expect(prepared?.screens).toStartWith("**画面1**\n");
  });

  test("keeps the names when the text is clean", async () => {
    const prepared = await setUp({ shots: SHOTS }).prepare();

    expect(prepared?.screens).toStartWith("**画面1: `設定`**\n");
  });

  test("lets a stop through", async () => {
    const world: ReturnType<typeof setUp> = setUp({
      shots: SHOTS,
      scan: async () => {
        world.control.stop("run-1");
        return { kind: "clean" };
      },
    });

    expect(
      await world.prepare().catch((error: unknown) => error),
    ).toBeInstanceOf(RunStopped);
  });
});

describe("postCaptureComment", () => {
  test("posts the images and then the video to the pull request", async () => {
    const world = setUp({ shots: SHOTS, video: VIDEO });

    expect([await world.post(), world.logged]).toEqual([[], []]);

    const [input] = world.posted;
    const files = await Promise.all(
      (input?.files ?? []).map(async ({ name, open }) => [
        name,
        await new Response(await open()).text(),
      ]),
    );
    expect(world.posted).toHaveLength(1);
    expect(input).toMatchObject({
      fullName: "acme/blog",
      number: 7,
      marker: captureCommentMarker("run-1", PUSHED),
    });
    expect(input?.body).toContain("![画面1の広い幅](1-wide.png)");
    expect(files).toEqual([
      ["1-wide.png", "/data/runs/run-1/screenshots/1-wide.png"],
      ["recording.webm", "/data/runs/run-1/recording.webm"],
    ]);
  });

  test.each<[string, Options, readonly string[]]>([
    ["the video", { shots: NO_SHOTS, video: VIDEO }, ["recording.webm"]],
    ["the images", { shots: SHOTS, video: NO_VIDEO }, ["1-wide.png"]],
  ])("posts only %s when the other is missing", async (_case, given, names) => {
    const world = setUp(given);

    await world.post();

    expect(world.posted[0]?.files.map(({ name }) => name)).toEqual([...names]);
  });

  test("posts nothing when there is nothing to post", async () => {
    const world = setUp();

    expect([await world.post(), world.posted]).toEqual([[], []]);
  });

  test("tells and logs why it could not post", async () => {
    const world = setUp({
      shots: SHOTS,
      answer: { ok: false, detail: "gh pr comment failed: no access" },
    });

    expect(await world.post()).toEqual([
      "could not post all of the recording and the screenshots to the pull request: gh pr comment failed: no access",
    ]);
    expect(world.logged).toEqual([
      "Could not post all of the recording and the screenshots of run run-1: gh pr comment failed: no access",
    ]);
  });
});

describe("revisionScreenScriptFor", () => {
  const contextOf = (input: {
    comment: boolean;
    screenshots: boolean;
    recording: boolean;
  }) => {
    const base = fakeContext(NOW);
    return fakeContext(NOW, {
      run: { ...base.run, recording: input.recording },
      config: {
        setup: [],
        checks: [{ name: "test", run: "bun test" }],
        recording: { run: "bun record", ...input },
        prTemplate: null,
        protectedPaths: [],
        workflowChanges: "hold",
      },
      deps: {
        runDesigns: createFakeRunDesigns([
          {
            runId: "run-1",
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
              sections: [{ kind: "screen", text: "A box" }],
            },
            mockup: { outcome: "drawn", reason: null, assumptions: [] },
          },
        ]),
      },
    });
  };

  test.each([
    [false, true, true, undefined],
    [true, false, false, undefined],
    [true, false, true, { path: SCRIPT, records: true, screens: false }],
    [true, true, false, { path: SCRIPT, records: false, screens: true }],
    [true, true, true, { path: SCRIPT, records: true, screens: true }],
  ])(
    "with comment %p, screenshots %p, and recording %p gives %p",
    (comment, screenshots, recording, expected) => {
      expect(
        revisionScreenScriptFor(contextOf({ comment, screenshots, recording })),
      ).toEqual(expected);
    },
  );
});
