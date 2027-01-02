import { describe, expect, test } from "bun:test";

import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  MS_PER_MINUTE,
  RunFailure,
  SessionCapReached,
  type StageCap,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  BASE,
  BRANCH,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  lookAfterWork,
  lookAtUnseenScreens,
} from "@/server/application/run-work-item-screen-look";
import {
  SCREEN_LOOK_RESERVE,
  type UnseenScreen,
} from "@/server/domain/screen-look";

const NOW = new Date("2027-01-02T00:00:00.000Z");
const FIXED = "e".repeat(40);

const canLook = (screen: string): UnseenScreen => ({
  screen,
  state: "can_look",
  reason: "not yet",
});
const cannotLook = (screen: string): UnseenScreen => ({
  screen,
  state: "cannot_look",
  reason: "not in the preview",
});

// 見させる起動1回で起きること。
type Effect = {
  readonly tip?: string;
  readonly dirty?: true;
  readonly rewritten?: true;
  readonly throws?: unknown;
};

type Options = {
  readonly files?: readonly string[];
  readonly tip?: string | null;
  readonly dirty?: true;
  /** 挙げさせる起動ごとの答え。尽きたら、残りなし。 */
  readonly answers?: readonly (readonly UnseenScreen[] | "bad")[];
  readonly works?: readonly Effect[];
  /** 挙げさせる起動が、投げる例外。 */
  readonly answerThrows?: unknown;
  readonly budgetLeft?: number;
  readonly setup?: true;
  /** 変わったファイルを読むと、投げる例外。 */
  readonly changesThrows?: Error;
};

const OUTCOME = {
  kind: "completed",
  sessionId: "s",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: null,
  durationMs: 0,
  rateLimit: null,
} as const;

function setUp(options: Options = {}) {
  const git = {
    tip: options.tip === null ? undefined : (options.tip ?? HEAD),
    dirty: options.dirty === true,
    rewritten: false,
  };
  const events: string[] = [];
  const prompts: string[] = [];
  const labels: (string | undefined)[] = [];
  const caps: { cap: StageCap; stage: string | undefined }[] = [];
  const logged: string[] = [];
  const ranges: string[][] = [];
  let ask = 0;
  let work = 0;
  const session: AgentSession = {
    keepsCache: () => false,
    answer: async (_prompt, _schema, _purpose, label) => {
      events.push("ask");
      labels.push(label);
      if (options.answerThrows !== undefined) throw options.answerThrows;
      const screens = options.answers?.[ask] ?? [];
      ask += 1;
      return { ...OUTCOME, structuredOutput: screens };
    },
    work: async (prompt, _purpose, label) => {
      events.push("look");
      prompts.push(prompt);
      labels.push(label);
      const effect = options.works?.[work] ?? {};
      work += 1;
      git.tip = effect.tip ?? git.tip;
      git.dirty = effect.dirty === true;
      git.rewritten = effect.rewritten === true;
      if (effect.throws !== undefined) throw effect.throws;
      return OUTCOME;
    },
    read: () => {
      throw new Error("the look must not call read");
    },
    answerKeepingCache: () => {
      throw new Error("the look must not call answerKeepingCache");
    },
  };
  const context = fakeContext(NOW, {
    ...(options.setup === true ? { config: null } : {}),
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => 100 * MS_PER_MINUTE,
    },
    cappedSession: (cap, stage) => {
      caps.push({ cap, stage });
      return session;
    },
    deps: {
      unseenScreens: {
        jsonSchema: "{}",
        parse: (value) => (Array.isArray(value) ? value : undefined),
      },
      git: {
        ...NO_GIT,
        currentBranch: async () => BRANCH,
        branchHead: async () => git.tip,
        isClean: async () => !git.dirty,
        isAncestor: async () => !git.rewritten,
        changesSince: async (_repo, from, to) => {
          ranges.push([from, to]);
          if (options.changesThrows !== undefined) throw options.changesThrows;
          return (options.files ?? ["src/page.tsx"]).map((path) => ({
            status: "M",
            path,
            oldMode: "100644",
            newMode: "100644",
          }));
        },
        restoreWorktree: async (_repo, _path, _branch, sha) => {
          events.push(`restore ${sha}`);
          git.tip = sha;
          git.dirty = false;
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
    run: () => lookAfterWork(context),
    git,
    events,
    prompts,
    labels,
    caps,
    logged,
    ranges,
  };
}

describe("lookAfterWork", () => {
  test("has the agent look at the screens that it can open and did not look at", async () => {
    const world = setUp({
      answers: [[canLook("partly captured run"), cannotLook("loading")]],
    });

    await world.run();

    expect(world.events).toEqual(["ask", "look", "ask"]);
    expect(world.prompts[0]).toContain("- partly captured run");
    expect(world.prompts[0]).not.toContain("loading");
  });

  test.each([
    ["nothing is left", []],
    ["the rest cannot be opened", [cannotLook("loading")]],
  ])("goes on without a look when %s", async (_name, screens) => {
    const world = setUp({ answers: [screens] });

    await world.run();

    expect(world.events).toEqual(["ask"]);
  });

  test("goes on after two looks even when screens are still left", async () => {
    const left = [canLook("dialog")];
    const world = setUp({ answers: [left, left, left] });

    await world.run();

    expect(world.events).toEqual(["ask", "look", "ask", "look"]);
  });

  test("keeps the commits of a look that repaired a screen", async () => {
    const world = setUp({
      answers: [[canLook("dialog")]],
      works: [{ tip: FIXED }],
    });

    await world.run();

    expect(world.git.tip).toBe(FIXED);
  });

  test("reads only what the run added", async () => {
    const world = setUp();

    await world.run();

    expect(world.ranges).toEqual([[BASE, HEAD]]);
  });

  test("logs that it skipped the check because of uncommitted changes", async () => {
    const world = setUp({ dirty: true });

    await world.run();

    expect(world.logged).toEqual([
      "The changed screens of run run-1 were not checked: the worktree has uncommitted changes",
    ]);
  });

  test("names at most 20 screens in one look", async () => {
    const world = setUp({
      answers: [
        Array.from({ length: 21 }, (_, index) => canLook(`s${index + 1}.`)),
      ],
    });

    await world.run();

    expect(world.prompts[0]?.match(/^- s\d+\.$/gm)).toHaveLength(20);
  });

  test("leaves what the look did not commit to the checks", async () => {
    const world = setUp({
      answers: [[canLook("dialog")]],
      works: [{ dirty: true }],
    });

    await world.run();

    expect(world.events).toEqual(["ask", "look"]);
    expect(world.git.dirty).toBe(true);
  });

  test.each([
    ["no screen code changed", { files: ["src/a.ts", "src/a.small.test.tsx"] }],
    ["no commit was added", { tip: BASE }],
    ["the branch cannot be read", { tip: null }],
    ["the worktree has uncommitted changes", { dirty: true }],
  ] satisfies [string, Options][])(
    "asks nothing when %s",
    async (_name, options) => {
      const world = setUp(options);

      await world.run();

      expect(world.events).toEqual([]);
    },
  );

  test("asks nothing in a setup run", async () => {
    const world = setUp({ setup: true });

    await world.run();

    expect(world.caps).toEqual([]);
  });

  test("leaves what the review and the text of the pull request need", async () => {
    const world = setUp({ budgetLeft: SCREEN_LOOK_RESERVE.reserveUsd + 2 });

    await world.run();

    expect(world.caps).toMatchObject([
      { cap: { budgetUsd: 2 }, stage: "look_at_screens" },
    ]);
  });

  test("asks nothing and logs when too little of the budget is left", async () => {
    const world = setUp({ budgetLeft: SCREEN_LOOK_RESERVE.reserveUsd + 0.5 });

    await world.run();

    expect(world.events).toEqual([]);
    expect(world.logged).toEqual([
      "The changed screens of run run-1 were not checked: reason=budget_short",
    ]);
  });

  test.each([
    ["no screen code changed", { files: ["src/a.ts"] }],
    ["no commit was added", { tip: BASE }],
  ] satisfies [string, Options][])(
    "logs nothing when too little is left and %s",
    async (_name, options) => {
      const world = setUp({ ...options, budgetLeft: 1 });

      await world.run();

      expect(world.logged).toEqual([]);
    },
  );

  test("logs how many screens the agent named, without their text", async () => {
    const world = setUp({
      answers: [
        [canLook("dialog"), cannotLook("loading"), cannotLook("error")],
        [cannotLook("loading")],
      ],
    });

    await world.run();

    expect(world.logged).toEqual([
      "The unseen screens of run run-1: can_look=1 cannot_look=2",
      "The unseen screens of run run-1: can_look=0 cannot_look=1",
    ]);
  });

  test("logs that the looks ended without asking for what is left", async () => {
    const left = [canLook("dialog")];
    const world = setUp({ answers: [left, left] });

    await world.run();

    expect(world.logged.at(-1)).toBe(
      "The looks at the changed screens of run run-1 reached the limit of 2: what is still unseen was not asked",
    );
  });

  test("goes on and logs when the answer cannot be read", async () => {
    const world = setUp();
    world.context.deps.unseenScreens.parse = () => undefined;

    await world.run();

    expect(world.events).toEqual(["ask"]);
    expect(world.logged).toEqual([
      "The unseen screens of run run-1 could not be read",
    ]);
  });

  test("goes on and logs when the changes cannot be read", async () => {
    const world = setUp({ changesThrows: new Error("git is gone") });

    await world.run();

    expect(world.events).toEqual([]);
    expect(world.logged).toEqual([
      "Failed to read whether run run-1 changed the screens: Error: git is gone",
    ]);
  });

  test.each([
    ["rewrote the history", { tip: FIXED, rewritten: true }],
    [
      "stopped at its cap with changes left",
      {
        dirty: true,
        throws: new SessionCapReached("look_at_screens", "budget", "cap"),
      },
    ],
    [
      "failed after a commit",
      { tip: FIXED, throws: new RunFailure("agent_error", "crashed") },
    ],
  ] satisfies [string, Effect][])(
    "puts the work back to before the look when the look %s",
    async (_name, effect) => {
      const world = setUp({
        answers: [[canLook("dialog")]],
        works: [effect],
      });

      await world.run();

      expect(world.events).toEqual(["ask", "look", `restore ${HEAD}`]);
    },
  );

  test("does not touch the worktree when a failed look left nothing", async () => {
    const world = setUp({
      answers: [[canLook("dialog")]],
      works: [{ throws: new RunFailure("agent_error", "crashed") }],
    });

    await world.run();

    expect(world.events).toEqual(["ask", "look"]);
    expect(world.logged.slice(1)).toEqual([
      "The look at the changed screens of run run-1 did not finish: reason=agent_error kind=agent_error",
    ]);
  });

  test.each([
    ["a stop", new RunStopped()],
    ["the usage limit", new UsageLimitReached(null)],
    ["changed extension files", new RunFailure("extension_mismatch", "x")],
  ])("passes %s on", async (_name, error) => {
    const world = setUp({
      answers: [[canLook("dialog")]],
      works: [{ throws: error }],
    });

    expect(await world.run().catch((caught: unknown) => caught)).toBe(error);
  });
});

describe("lookAtUnseenScreens", () => {
  test("names the launches as the caller asks", async () => {
    const world = setUp({ answers: [[canLook("dialog")]] });

    await lookAtUnseenScreens(world.context, {
      stage: "look_in_fix",
      from: BASE,
      left: { budgetUsd: 10, timeMs: 60 * MS_PER_MINUTE },
      reserve: SCREEN_LOOK_RESERVE,
      label: "fixing_findings",
    });

    expect(world.labels).toEqual([
      "fixing_findings",
      "fixing_findings",
      "fixing_findings",
    ]);
  });

  test.each([
    [
      "the list of the screens",
      { answerThrows: new UsageLimitReached(null) },
      ["ask"],
    ],
    [
      "the look",
      { works: [{ tip: FIXED, throws: new UsageLimitReached(null) }] },
      ["ask", "look", `restore ${HEAD}`],
    ],
  ])(
    "goes on in the stage of the fix when %s reaches the usage limit",
    async (_name, options, events) => {
      const world = setUp({ answers: [[canLook("dialog")]], ...options });

      const looked = await lookAtUnseenScreens(world.context, {
        stage: "look_in_fix",
        from: BASE,
        left: { budgetUsd: 10, timeMs: 60 * MS_PER_MINUTE },
        reserve: SCREEN_LOOK_RESERVE,
      });

      expect(looked).toBe(true);
      expect(world.events).toEqual(events);
      expect(world.logged.at(-1)).toBe(
        "The look at the changed screens of run run-1 did not finish: reason=usage_limited",
      );
    },
  );
});
