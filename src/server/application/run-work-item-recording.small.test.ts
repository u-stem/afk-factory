import { describe, expect, test } from "bun:test";

import { createRunControl, RunStopped } from "@/server/application/run-control";
import { RunFailure } from "@/server/application/run-work-item-context";
import {
  BRANCH,
  createFakeRunRecordings,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  recordingScriptFor,
  recordScreen,
  settleInterruptedRecording,
} from "@/server/application/run-work-item-recording";
import type { RecordingReason, RunRecording } from "@/server/domain/recording";
import type { WorkItemKind } from "@/server/domain/work-item";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const MINUTE = 60_000;
const SCRIPT = "/data/runs/run-0/out/recording-script.ts";
const WRITTEN = "/data/runs/run-0/out/recording.webm";
const VIDEO = "/data/runs/run-1/recording.webm";
const OTHER = "d".repeat(40);
const UI_FILES = ["src/server/a.ts", "src/client/a.tsx"];

const BASE = { runId: "run-1", headSha: HEAD, createdAt: NOW };
const STARTED: RunRecording = { ...BASE, state: "started" };
const RECORDED: RunRecording = {
  ...BASE,
  state: "finished",
  outcome: "recorded",
  reason: null,
};
const failedFor = (reason: RecordingReason): RunRecording => ({
  ...BASE,
  state: "finished",
  outcome: "not_recorded",
  reason,
});

type Options = {
  /** 設定の `recording` をなくす。 */
  readonly command?: false;
  /** 実行の「録画を残す」。省くと、入。 */
  readonly keeps?: boolean;
  readonly kind?: WorkItemKind;
  readonly timeLeft?: number | Error;
  readonly script?: false;
  /** コマンドを流した後の、録画の大きさ。省くと、1000バイト。null なら、ない。 */
  readonly video?: number | null;
  readonly clearThrows?: Error;
  readonly result?: { ok: boolean; output: string; timedOut?: boolean } | Error;
  /** 作業のフォルダに、変更が残っている。 */
  readonly dirty?: boolean;
  readonly restoreThrows?: Error;
  /** コマンドの後、作業のフォルダを確かめる間に、利用者が止める。 */
  readonly stopsAfterCommand?: true;
  readonly initial?: readonly RunRecording[];
};

function setUp(options: Options = {}) {
  const events: string[] = [];
  const runs: { command: string; options: unknown }[] = [];
  const logged: string[] = [];
  const recordings = createFakeRunRecordings(options.initial);
  const control = createRunControl();
  const base = fakeContext(NOW);
  const context = fakeContext(NOW, {
    run: {
      ...base.run,
      continuesRunId: "run-0",
      recording: options.keeps ?? true,
    },
    stop: control.begin("run-1"),
    item: { ...base.item, kind: options.kind ?? "feature" },
    usage: {
      ...base.usage,
      timeLeft: () => {
        if (options.timeLeft instanceof Error) throw options.timeLeft;
        return options.timeLeft ?? 100 * MINUTE;
      },
      runCommand: async (command, given) => {
        events.push(`run while ${recordings.rows()[0]?.state}`);
        runs.push({ command, options: given });
        if (options.result instanceof Error) throw options.result;
        return options.result ?? { ok: true, output: "" };
      },
    },
    config: {
      setup: [],
      checks: [{ name: "test", run: "bun test" }],
      ...(options.command === false
        ? {}
        : { recording: { run: "bun record" } }),
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    deps: {
      runRecordings: recordings,
      recordingFiles: {
        sizeOf: async (path) => {
          events.push(`size ${path}`);
          if (path === SCRIPT) return options.script === false ? undefined : 10;
          return options.video === null ? undefined : (options.video ?? 1000);
        },
      },
      runOutputs: {
        prepare: async ({ written }) => {
          events.push(`clear ${written}`);
          if (options.clearThrows !== undefined) throw options.clearThrows;
        },
        take: async ({ written, kept }) => {
          events.push(`take ${written} ${kept}`);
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
    record: (files: readonly string[] = UI_FILES) =>
      recordScreen(context, HEAD, files),
    settle: () => settleInterruptedRecording(context),
    script: () => recordingScriptFor(context),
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

const DISABLED = [
  ["the config has no command", { command: false }],
  ["the item does not keep a recording", { keeps: false }],
  ["the item is an initial setup", { kind: "setup" }],
  ["the item is an investigation", { kind: "investigation" }],
] as const satisfies readonly (readonly [string, Options])[];

describe("recordingScriptFor", () => {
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

describe("recordScreen", () => {
  test.each(DISABLED)("does nothing when %s", async (_case, options) => {
    const world = setUp(options);

    await world.record();

    expect([world.events, world.recordings.saved()]).toEqual([[], []]);
  });

  test("does nothing when the change has no UI code", async () => {
    const world = setUp();

    await world.record(["src/server/a.ts", "src/client/a.test.tsx"]);

    expect([world.events, world.recordings.saved()]).toEqual([[], []]);
  });

  test("clears the old video, writes a started record, runs, and then checks the video", async () => {
    const world = setUp();

    await world.record();

    expect([world.events, world.recordings.rows()]).toEqual([
      [
        `size ${SCRIPT}`,
        `clear ${WRITTEN}`,
        "run while started",
        `take ${WRITTEN} ${VIDEO}`,
        `size ${VIDEO}`,
      ],
      [RECORDED],
    ]);
  });

  test("gives the command three minutes, the script and the path of the video", async () => {
    const world = setUp();

    await world.record();

    expect(world.runs).toEqual([
      {
        command: "bun record",
        options: {
          timeoutMs: 3 * MINUTE,
          env: { AFK_RECORDING_SCRIPT: SCRIPT, AFK_RECORDING_OUTPUT: WRITTEN },
        },
      },
    ]);
  });

  test.each([
    ["no time is left", { timeLeft: 0 }, "time_short"],
    [
      "the time is used up",
      { timeLeft: new RunFailure("time_exceeded", "used up") },
      "time_short",
    ],
    ["there is no script", { script: false }, "no_script"],
    [
      "the old video cannot be removed",
      { clearThrows: new Error("EACCES") },
      "no_video",
    ],
  ] as const)(
    "does not run the command and records why when %s",
    async (_case, options, reason) => {
      const world = setUp(options);

      await world.record();

      expect([world.runs, world.recordings.rows()]).toEqual([
        [],
        [failedFor(reason)],
      ]);
    },
  );

  test.each([
    ["failed", { result: { ok: false, output: "boom" } }, "command_failed"],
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
    ["wrote no video", { video: null }, "no_video"],
    ["wrote an empty video", { video: 0 }, "no_video"],
    ["wrote a large video", { video: 50 * 1024 * 1024 + 1 }, "too_large"],
  ] as const)(
    "removes the video and records why when the command %s",
    async (_case, options, reason) => {
      const world = setUp(options);

      await world.record();

      expect([
        world.recordings.rows(),
        world.events.at(-1),
        world.logged,
      ]).toEqual([
        [failedFor(reason)],
        `clear ${WRITTEN}`,
        [`The recording of run run-1 has no video: reason=${reason}`],
      ]);
    },
  );

  test("puts the worktree back after the command", async () => {
    const world = setUp({ dirty: true });

    await world.record();

    expect([world.events.slice(3), world.recordings.rows()]).toEqual([
      [
        `restore ${BRANCH} ${HEAD}`,
        `take ${WRITTEN} ${VIDEO}`,
        `size ${VIDEO}`,
      ],
      [RECORDED],
    ]);
  });

  test("keeps the video when the worktree cannot be put back", async () => {
    const world = setUp({ dirty: true, restoreThrows: new Error("locked") });

    await world.record();

    expect([world.recordings.rows(), world.logged]).toEqual([
      [{ ...RECORDED, needsRestore: true }],
      [
        "Failed to put the branch of run run-1 back to the verified commit: Error: locked",
      ],
    ]);
  });

  test.each([
    ["a pause", new RunStopped()],
    ["another failure", new RunFailure("agent_error", "x")],
  ])("lets %s through and keeps the started record", async (_case, error) => {
    const world = setUp({ result: error });

    const caught = await thrown(world.record());

    expect([caught, world.recordings.rows()]).toEqual([error, [STARTED]]);
  });

  test("keeps the started record when the user stops the run after the command", async () => {
    const world = setUp({ stopsAfterCommand: true });

    const caught = await thrown(world.record());

    expect([caught, world.recordings.rows()]).toEqual([
      new RunStopped(),
      [STARTED],
    ]);
  });

  test.each([
    ["a video", RECORDED],
    ["no video", failedFor("command_failed")],
  ])(
    "does not run again on the commit that left %s",
    async (_case, earlier) => {
      const world = setUp({ initial: [earlier] });

      await world.record();

      expect([world.events, world.recordings.rows()]).toEqual([[], [earlier]]);
    },
  );

  test("replaces the recording of an older commit", async () => {
    const world = setUp({ initial: [{ ...RECORDED, headSha: OTHER }] });

    await world.record();

    expect(world.recordings.rows()).toEqual([RECORDED]);
  });

  test("removes the recording of an older commit when no UI code is left", async () => {
    const world = setUp({ initial: [{ ...RECORDED, headSha: OTHER }] });

    await world.record(["src/server/a.ts"]);

    expect([world.events, world.recordings.rows()]).toEqual([
      [`clear ${WRITTEN}`],
      [],
    ]);
  });
});

describe("settleInterruptedRecording", () => {
  test("puts the worktree back, and then drops the video and the record", async () => {
    const world = setUp({ initial: [STARTED], dirty: true });

    await world.settle();

    expect([world.events, world.recordings.rows()]).toEqual([
      [`restore ${BRANCH} ${HEAD}`, `clear ${WRITTEN}`],
      [],
    ]);
  });

  test("puts the worktree back and keeps the result when an earlier flow could not", async () => {
    const world = setUp({
      initial: [{ ...RECORDED, needsRestore: true }],
      dirty: true,
    });

    await world.settle();

    expect([world.events, world.recordings.rows()]).toEqual([
      [`restore ${BRANCH} ${HEAD}`],
      [{ ...RECORDED, needsRestore: false }],
    ]);
  });

  test("fails and keeps the record when the worktree cannot be put back", async () => {
    const world = setUp({
      initial: [STARTED],
      dirty: true,
      restoreThrows: new Error("locked"),
    });

    const caught = await thrown(world.settle());

    expect([caught, world.recordings.rows()]).toEqual([
      new RunFailure(
        "publish_failed",
        "could not put the branch back to the verified commit after the recording command",
      ),
      [STARTED],
    ]);
  });

  test.each([
    ["there is no record", []],
    ["the record is finished", [RECORDED]],
  ])("does nothing when %s", async (_case, initial) => {
    const world = setUp({ initial, dirty: true });

    await world.settle();

    expect([world.events, world.recordings.rows()]).toEqual([[], initial]);
  });
});
