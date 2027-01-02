import { describe, expect, test } from "bun:test";

import { NameOnly } from "@/server/application/loggable-error";
import type {
  AgentOutcome,
  AgentRequest,
  ReadAudit,
} from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import type { Run } from "@/server/application/ports/run-repository";
import { createRunControl } from "@/server/application/run-control";
import { createAgentSessions } from "@/server/application/run-work-item-agent";
import {
  MS_PER_MINUTE,
  RunFailure,
  type RunWorkItemDeps,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeAgentTelemetry,
  createFakeRunLaunches,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { RunImages } from "@/server/application/run-work-item-image-prompts";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { ON_MAC, type RunPlace } from "@/server/domain/run-place";
import { launchPurposeOfRole } from "@/server/domain/run-session";

const NOW = new Date("2026-12-14T00:00:00.000Z");
const PLACE: RunPlace = { kind: "sandbox", name: "afk-1" };

// 失敗した約束の理由を取り出す。成功したら、失敗として知らせる。
async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return new Error("did not fail");
}

type Reply = {
  readonly sessionId: string;
  readonly totalCostUsd: number;
  readonly durationMs: number;
  /** 完了せず、この終わり方で止まる。費用は知らせない。 */
  readonly stop?:
    "budget_exceeded" | "timed_out" | "sandbox_failed" | "usage_limited";
  /** 利用の上限で止まったとき、codex が知らせる、枠が戻る時刻。 */
  readonly usageResetsAt?: Date;
  /** 読むだけの起動が、結果に持たせる、読んだ場所の確かめ。 */
  readonly audit?: ReadAudit;
  /** `system/init` が知らせる claude の版。省くと、知らせない。 */
  readonly claudeCodeVersion?: string;
  /** `system/init` が知らせるモデルの名前。省くと、知らせない。 */
  readonly model?: string;
  /** 結果が知らせる、呼んだモデル。省くと、読めなかったものとして返す。 */
  readonly usedModels?: readonly string[];
  /** 真なら、`system/init` を受ける前に終わる。 */
  readonly beforeInit?: true;
  /** 終わった後に知らせる、モデルを呼んだ記録。省くと、知らせない。 */
  readonly calls?: AgentOutcome["calls"];
  /** 真なら、1回の起動の中で、`system/init` を2回受ける。 */
  readonly initTwice?: true;
  /** 真なら、エージェントを動かす関数が、結果を返さずに例外を投げる。 */
  readonly crash?: true;
  /** 真なら、`system/init` を受けた後に、結果を返さずに例外を投げる。 */
  readonly crashAfterInit?: true;
};

// 実行と、主のセッションのほかに持つセッションを、メモリの保存先に持つ。
// `open` は、流れを始めるたびに呼ぶ。一時停止の後の再開は、保存先の行から、使用量とセッションを作り直す。
// 偽のエージェントは、続けるセッションの ID を渡されなければ、`replies` の次の答えの ID で新しく始める。
// 渡されれば、その ID のセッションを続ける。費用は、`replies` の次の答えの値を、セッションの合計として知らせる。
function scenario(
  replies: readonly Reply[],
  options: {
    readonly changedExtension?: string;
    /** 渡した拡張の記録。省くと、何も渡していない。 */
    readonly record?: WrittenExtensions["record"];
    /** レビューの実行か。真なら、記録のない直前の起動を、作業の起動とみなさない。 */
    readonly reviews?: boolean;
    /** コードを動かすレビューの実行が渡す、同じ道具を渡すための確かめ。省くと、渡さない。`unchanged` は、順に返す答えで、尽きたら真。 */
    readonly sharing?: { readonly unchanged?: readonly boolean[] };
    /** 記録の送り先の、どの手が失敗するか。 */
    readonly telemetryFails?: "keys" | "open" | "close";
    /** タスクの画像。省くと、画像のないタスク。 */
    readonly images?: RunImages;
    /** セッションの会話が要約された回数を、起動の前に読むたびに、順に返す答え。例外なら投げる。省くと、条件を渡し直さない実行。 */
    readonly summaries?: readonly (number | Error)[];
    /** 起動の、モデルを呼んだ記録を読む。省くと、記録はない。 */
    readonly listCalls?: RunWorkItemDeps["apiCalls"]["listByLaunch"];
    /** 起動が知らせた、モデルを呼んだ記録を残す。省くと、捨てる。 */
    readonly addCalls?: RunWorkItemDeps["apiCalls"]["addAll"];
  } = {},
) {
  let run: Run = fakeContext(NOW).run;
  const runSessions = createFakeRunSessions([], (totals) => {
    run = { ...run, ...totals };
  });
  const requests: AgentRequest[] = [];
  const completed: string[] = [];
  const runLaunches = createFakeRunLaunches();
  const fakeTelemetry = createFakeAgentTelemetry();
  const agentTelemetry = {
    ...fakeTelemetry,
    open: (launch: Parameters<typeof fakeTelemetry.open>[0]) => {
      if (options.telemetryFails === "open") throw new Error("open failed");
      return fakeTelemetry.open(launch);
    },
    close: (target: Parameters<typeof fakeTelemetry.close>[0]) => {
      fakeTelemetry.close(target);
      if (options.telemetryFails === "close") throw new Error("close failed");
    },
  };
  // 起動の鍵は、作った順に `launch-key-1`、`launch-key-2`、… になる。
  let keys = 0;
  const ids = {
    generate: () => {
      if (options.telemetryFails === "keys") throw new Error("keys failed");
      return `launch-key-${++keys}`;
    },
  };
  const logged: { message: string; error: unknown }[] = [];
  const logError = (message: string, error: unknown) => {
    logged.push({ message, error });
  };
  const reads = { begin: 0, end: 0 };
  let next = 0;
  const agent = {
    run: async (request: AgentRequest): Promise<AgentOutcome> => {
      requests.push(request);
      const reply = replies[next];
      next += 1;
      if (reply === undefined) throw new Error("no reply is left");
      if (reply.crash === true) throw new Error("agent crashed");
      const sessionId = request.resumeSessionId ?? reply.sessionId;
      if (reply.beforeInit !== true) {
        const init = {
          sessionId,
          claudeCodeVersion: reply.claudeCodeVersion ?? null,
          model: reply.model ?? null,
        };
        request.onInit(init);
        if (reply.initTwice === true) request.onInit(init);
      }
      if (reply.crashAfterInit === true) throw new Error("agent crashed");
      if (reply.stop !== undefined) {
        return {
          kind: reply.stop,
          sessionId,
          totalCostUsd: null,
          detail: `stopped: ${reply.stop}`,
          durationMs: reply.durationMs,
          rateLimit: null,
          readAudit: reply.audit,
          usedModels: reply.usedModels ?? null,
          usageResetsAt: reply.usageResetsAt,
        };
      }
      return {
        kind: "completed",
        sessionId,
        totalCostUsd: reply.totalCostUsd,
        resultText: `answer of ${sessionId}`,
        structuredOutput: null,
        durationMs: reply.durationMs,
        rateLimit: null,
        readAudit: reply.audit,
        usedModels: reply.usedModels ?? null,
        calls: reply.calls,
      };
    },
  };
  const unchanged = [...(options.sharing?.unchanged ?? [])];
  const summaries = [...(options.summaries ?? [])];
  // 回数を尋ねられたセッション。順に並べる。
  const summaryQueries: string[] = [];
  // 起動の前に読む claude の版。流れの途中で変えられる。
  const claude: { version: string | null } = { version: "2.1.354" };
  const versionReads: string[] = [];
  const open = (
    settings = DEFAULT_FACTORY_SETTINGS,
    launches?: RunWorkItemDeps["runLaunches"],
  ) => {
    const stop = createRunControl().begin("run-1");
    const { deps } = fakeContext(NOW);
    const usage = createRunUsage(
      {
        ...deps,
        runs: {
          ...deps.runs,
          update: (_id, changes) => {
            run = { ...run, ...changes };
            return true;
          },
        },
        runSessions,
        clock: { now: () => NOW },
      },
      {
        run,
        settings,
        worktree: "/data/runs/run-1/worktree",
        place: { current: PLACE },
        stop,
      },
    );
    const sessions = createAgentSessions(
      {
        agent,
        agentVersion: {
          read: async (cwd) => {
            versionReads.push(cwd);
            return claude.version;
          },
        },
        status: { recordRateLimit: () => {} },
        runLaunches: launches ?? runLaunches,
        apiCalls: {
          addAll: options.addCalls ?? (() => {}),
          listByLaunch: options.listCalls ?? (() => []),
        },
        clock: { now: () => NOW },
        ids,
        agentTelemetry,
        logError,
      },
      {
        runId: "run-1",
        usage,
        settings,
        cwd: "/data/runs/run-1/worktree",
        place: PLACE,
        extensions: {
          dir: "/data/runs/run-1/ext",
          expected: {
            tools: ["Bash", "Edit"],
            disallowedTools: [],
            mcpServers: ["afk-github"],
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
          },
          record: options.record ?? [],
          findChange: async () => options.changedExtension,
        },
        audience: "work",
        logFile: "/data/runs/run-1/agent.jsonl",
        images: options.images ?? { files: [], missing: [] },
        conditions:
          options.summaries === undefined
            ? null
            : {
                countSummaries: async (sessionId) => {
                  summaryQueries.push(sessionId);
                  const count = summaries.shift() ?? 0;
                  if (count instanceof Error) throw count;
                  return count;
                },
                text: () => "the conditions",
              },
        phase: () => "implementing",
        stop,
        onWorkCompleted: (resultText) => completed.push(resultText),
        assumedWorkPurpose: options.reviews === true ? null : "build",
        sharing:
          options.sharing === undefined
            ? null
            : { trackedFilesUnchanged: async () => unchanged.shift() ?? true },
        reads: {
          begin: () => {
            reads.begin += 1;
          },
          end: () => {
            reads.end += 1;
          },
        },
      },
    );
    return { usage, ...sessions };
  };
  return {
    open,
    requests,
    completed,
    reads,
    runSessions,
    runLaunches,
    agentTelemetry: fakeTelemetry,
    logged,
    claude,
    versionReads,
    summaryQueries,
    run: () => run,
  };
}

const MAIN: Reply = {
  sessionId: "main-session",
  totalCostUsd: 1,
  durationMs: 100,
};
const REVIEW: Reply = {
  sessionId: "review-session",
  totalCostUsd: 0.4,
  durationMs: 3000,
};
const REVIEW_AGAIN: Reply = {
  sessionId: "review-session-2",
  totalCostUsd: 0.3,
  durationMs: 1000,
};
const ANSWER: Reply = { ...MAIN, totalCostUsd: 1.5, durationMs: 200 };

describe("createAgentSessions", () => {
  test("resumes the main session after a secondary session ran", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");

    await session.answer("write the pull request text", "{}", "text");

    expect(world.requests[2]?.resumeSessionId).toBe("main-session");
  });

  test("keeps the instructions of the main session for a launch that only answers", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answer("write the pull request text", "{}", "text");

    expect(world.requests.map(({ audience }) => audience)).toEqual([
      "work",
      "work",
    ]);
  });

  test("gives a secondary session only the instructions that every session gets", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.audience).toBe("read");
  });

  // VM のはずの作業が、黙って Mac で動くと、閉じ込めたことにならないため。
  test("runs every launch of the main session where the run works", async () => {
    const world = scenario([MAIN, ANSWER, ANSWER]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");
    await cappedSession({ budgetUsd: 1, timeMs: MS_PER_MINUTE }).work(
      "fix",
      "build",
      "fixing_findings",
    );

    await session.answer("write the pull request text", "{}", "text");

    expect(world.requests.map(({ place }) => place)).toEqual([
      PLACE,
      PLACE,
      PLACE,
    ]);
  });

  test("runs a secondary session on the Mac", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.place).toEqual(ON_MAC);
  });

  test("starts a secondary session without the main session", async () => {
    const world = scenario([MAIN, REVIEW]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");

    await secondarySession("pre_review").read("review", "review");

    expect(world.requests[1]?.resumeSessionId).toBeNull();
  });

  test("keeps the session id of the run on the main session", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");
    await session.answer("write the pull request text", "{}", "text");

    expect(world.run().sessionId).toBe("main-session");
  });

  test("keeps the session id of the secondary session in its own row", async () => {
    const world = scenario([MAIN, REVIEW]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");

    await secondarySession("pre_review").read("review", "review");

    expect(world.runSessions.rows()).toEqual([
      {
        runId: "run-1",
        role: "pre_review",
        sessionId: "review-session",
        costUsd: 0.4,
        settledCostUsd: 0,
        activeMs: 3000,
      },
    ]);
  });

  test("adds up the cost of every session to the cost of the run", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");

    await session.answer("write the pull request text", "{}", "text");

    expect(world.run().costUsd).toBe(1.9);
  });

  test("adds up the time of every session to the time of the run", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");

    await session.answer("write the pull request text", "{}", "text");

    expect(world.run().activeMs).toBe(3300);
  });

  test("resumes the main session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement", "build");
    await first.secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .session.answer("write the pull request text", "{}", "text");

    expect(world.requests[2]?.resumeSessionId).toBe("main-session");
  });

  test("resumes the secondary session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, REVIEW]);
    const first = world.open();
    await first.session.work("implement", "build");
    await first.secondarySession("pre_review").read("review", "review");

    await world.open().secondarySession("pre_review").read("go on", "review");

    expect(world.requests[2]?.resumeSessionId).toBe("review-session");
  });

  test("keeps both costs after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement", "build");
    await first.secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .session.answer("write the pull request text", "{}", "text");

    expect(world.run().costUsd).toBe(1.9);
  });

  test("keeps the cost of the secondary session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement", "build");
    await first.secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .session.answer("write the pull request text", "{}", "text");

    expect(world.runSessions.rows()[0]?.costUsd).toBe(0.4);
  });

  test("does not keep the last sentence of a secondary session for the stop that waits for input", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").work("review", "review");

    expect(world.completed).toEqual([]);
  });

  test("keeps the last sentence of the main session for the stop that waits for input", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.completed).toEqual(["answer of main-session"]);
  });

  test("does not write the checks of the read places for a secondary session", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.reads).toEqual({ begin: 0, end: 0 });
  });

  test("gives a read launch of the main session the GitHub-reading server", async () => {
    const world = scenario([MAIN]);

    await world.open().session.read("read", "build");

    expect(world.requests[0]?.expected.mcpServers).toEqual(["afk-github"]);
  });

  test("gives a read launch of a secondary session no MCP server", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.expected.mcpServers).toEqual([]);
  });

  test("gives a read launch of a secondary session only the tools to read", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.expected.tools).toEqual(["Read", "Grep", "Glob"]);
  });

  test("passes the files that may be read outside the worktree to the launch", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review")
      .read("review", "review", ["/data/runs/run-1/pre-pr-review.patch"]);

    expect(world.requests[0]?.readableFiles).toEqual([
      "/data/runs/run-1/pre-pr-review.patch",
    ]);
  });

  const AUDIT: ReadAudit = {
    reads: 4,
    matched: 4,
    outside: 2,
    unconfirmed: 0,
    unknown: 0,
  };

  test("hands the check of the read places of a secondary session to the caller", async () => {
    const world = scenario([{ ...REVIEW, audit: AUDIT }]);
    const audits: (ReadAudit | undefined)[] = [];

    await world
      .open()
      .secondarySession("pre_review", { onReadAudit: (a) => audits.push(a) })
      .read("review", "review");

    expect(audits).toEqual([AUDIT]);
  });

  test("hands over the check of a launch that stopped midway too", async () => {
    const world = scenario([{ ...REVIEW, stop: "timed_out", audit: AUDIT }]);
    const audits: (ReadAudit | undefined)[] = [];

    await caught(
      world
        .open()
        .secondarySession("pre_review", { onReadAudit: (a) => audits.push(a) })
        .read("review", "review"),
    );

    expect(audits).toEqual([AUDIT]);
  });

  test("does not hand over a check for an answer launch, which reads nothing", async () => {
    const world = scenario([REVIEW]);
    const audits: (ReadAudit | undefined)[] = [];

    await world
      .open()
      .secondarySession("pre_review", { onReadAudit: (a) => audits.push(a) })
      .answer("answer", "{}", "review");

    expect(audits).toEqual([]);
  });

  test("passes the budget of the cap to a launch of the secondary session", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review", { cap: { budgetUsd: 2 } })
      .read("review", "review");

    expect(world.requests[0]?.budgetUsd).toBe(2);
  });

  test("passes the time of the cap to a launch of the secondary session", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review", { cap: { timeMs: 90_000 } })
      .read("review", "review");

    expect(world.requests[0]?.timeoutMs).toBe(90_000);
  });

  test("passes the budget and the time left of the run to a launch of the main session", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect([
      world.requests[0]?.budgetUsd,
      world.requests[0]?.timeoutMs,
    ]).toEqual([
      DEFAULT_FACTORY_SETTINGS.budgetUsd,
      DEFAULT_FACTORY_SETTINGS.timeLimitMinutes * MS_PER_MINUTE,
    ]);
  });

  test("takes the budget of the secondary sessions out of the budget a launch of the main session gets", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");

    await session.answer("write the pull request text", "{}", "text");

    expect(world.requests[2]?.budgetUsd).toBe(
      DEFAULT_FACTORY_SETTINGS.budgetUsd - 1.4,
    );
  });

  test("labels a launch of the main session with the phase of the run", async () => {
    const world = scenario([MAIN]);

    await world.open().session.read("read", "build");

    expect(world.requests[0]?.launchLabel).toBe("implementing");
  });

  test.each(["work", "read"] as const)(
    "labels a %s launch of a secondary session with the name of its role",
    async (method) => {
      const world = scenario([REVIEW]);

      await world
        .open()
        .secondarySession("pre_review")
        [method]("review", "review");

      expect(world.requests[0]?.launchLabel).toBe("pre_reviewing");
    },
  );

  test("labels an answer launch of a secondary session with the name of its role", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review")
      .answer("review", "{}", "review");

    expect(world.requests[0]?.launchLabel).toBe("pre_reviewing");
  });

  test("lets an answer launch of a secondary session name itself", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review")
      .answer("review", "{}", "review", "replying");

    expect(world.requests[0]?.launchLabel).toBe("replying");
  });

  test("throws the cap of a secondary session when a launch stopped at its budget", async () => {
    const world = scenario([{ ...REVIEW, stop: "budget_exceeded" }]);

    const error = await caught(
      world
        .open()
        .secondarySession("pre_review", { cap: { budgetUsd: 2 } })
        .read("review", "review"),
    );

    expect(error).toEqual(
      new SessionCapReached(
        "pre_review",
        "budget",
        "the pre_review session stopped at the budget of $2 it was given",
      ),
    );
  });

  test("throws the cap of a secondary session when a launch stopped at its time", async () => {
    const world = scenario([{ ...REVIEW, stop: "timed_out" }]);

    const error = await caught(
      world
        .open()
        .secondarySession("pre_review", { cap: { timeMs: 90_000 } })
        .read("review", "review"),
    );

    expect(error).toBeInstanceOf(SessionCapReached);
  });

  test("throws the failure of the run when a launch stopped at the budget of the run, not at the cap", async () => {
    const world = scenario([{ ...REVIEW, stop: "budget_exceeded" }]);

    const error = await caught(
      world
        .open()
        .secondarySession("pre_review", { cap: { budgetUsd: 50 } })
        .read("review", "review"),
    );

    expect(error).toEqual(
      new RunFailure("budget_exceeded", "stopped: budget_exceeded"),
    );
  });

  test("throws the failure of the run when a secondary session without a cap stopped", async () => {
    const world = scenario([{ ...REVIEW, stop: "timed_out" }]);

    const error = await caught(
      world.open().secondarySession("pre_review").read("review", "review"),
    );

    expect(error).toEqual(
      new RunFailure("time_exceeded", "stopped: timed_out"),
    );
  });

  test("throws the failure of the run when the main session stopped", async () => {
    const world = scenario([{ ...MAIN, stop: "budget_exceeded" }]);

    const error = await caught(world.open().session.work("implement", "build"));

    expect(error).toEqual(
      new RunFailure("budget_exceeded", "stopped: budget_exceeded"),
    );
  });

  test("starts a new empty session when asked to start fresh", async () => {
    const world = scenario([REVIEW, REVIEW_AGAIN]);
    await world.open().secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .secondarySession("pre_review", { fresh: true })
      .read("review again", "review");

    expect(world.requests[1]?.resumeSessionId).toBeNull();
  });

  test("keeps the cost of the finished session when starting fresh", async () => {
    const world = scenario([REVIEW, REVIEW_AGAIN]);
    await world.open().secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .secondarySession("pre_review", { fresh: true })
      .read("review again", "review");

    expect(world.run().costUsd).toBe(0.7);
  });

  test("keeps the settled cost and the new session id in the row when starting fresh", async () => {
    const world = scenario([REVIEW, REVIEW_AGAIN]);
    await world.open().secondarySession("pre_review").read("review", "review");

    await world
      .open()
      .secondarySession("pre_review", { fresh: true })
      .read("review again", "review");

    expect(world.runSessions.rows()).toEqual([
      {
        runId: "run-1",
        role: "pre_review",
        sessionId: "review-session-2",
        costUsd: 0.7,
        settledCostUsd: 0.4,
        activeMs: 4000,
      },
    ]);
  });

  test("continues the new session after starting fresh", async () => {
    const world = scenario([REVIEW, REVIEW_AGAIN, REVIEW_AGAIN]);
    await world.open().secondarySession("pre_review").read("review", "review");
    await world
      .open()
      .secondarySession("pre_review", { fresh: true })
      .read("review again", "review");

    await world.open().secondarySession("pre_review").read("go on", "review");

    expect(world.requests[2]?.resumeSessionId).toBe("review-session-2");
  });
});

describe("answerKeepingCache of createAgentSessions", () => {
  test("gives the launch the tools and the MCP servers of the work launch", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answerKeepingCache("write the pull request text", "text");

    expect(world.requests[1]?.expected).toEqual(world.requests[0]?.expected);
  });

  test("passes no JSON schema", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text");

    expect(world.requests[0]?.jsonSchema).toBeNull();
  });

  test("asks the runner to deny the tool calls", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text");

    expect(world.requests[0]?.denyToolCalls).toBe(true);
  });

  test("is not a read-only launch", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text");

    expect(world.requests[0]?.readOnly).toBe(false);
  });

  test("continues the main session", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answerKeepingCache("write", "text");

    expect(world.requests[1]?.resumeSessionId).toBe("main-session");
  });

  test("chooses the model by the purpose it was given", async () => {
    const world = scenario([MAIN]);

    await world
      .open({
        ...DEFAULT_FACTORY_SETTINGS,
        agentModel: "opus",
        textModel: "opus",
      })
      .session.answerKeepingCache("write", "text");

    expect(world.requests[0]?.model).toBe("opus");
  });

  test("labels the launch with the phase of the run", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text");

    expect(world.requests[0]?.launchLabel).toBe("implementing");
  });

  test("labels the launch with the name it was given", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text", "replying");

    expect(world.requests[0]?.launchLabel).toBe("replying");
  });

  test("replaces the cost of the session with the total that the launch reported", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answerKeepingCache("write", "text");

    expect(world.run().costUsd).toBe(1.5);
  });

  test("does not hand the last sentence to the stop that waits for input", async () => {
    const world = scenario([MAIN]);

    await world.open().session.answerKeepingCache("write", "text");

    expect(world.completed).toEqual([]);
  });

  test("throws the failure of the run when the launch stopped at the budget", async () => {
    const world = scenario([{ ...MAIN, stop: "budget_exceeded" }]);

    const error = await caught(
      world.open().session.answerKeepingCache("write", "text"),
    );

    expect(error).toMatchObject({ kind: "budget_exceeded" });
  });

  test("tells a sandbox that failed from an agent that failed", async () => {
    const world = scenario([{ ...MAIN, stop: "sandbox_failed" }]);

    const error = await caught(world.open().session.work("implement", "build"));

    expect(error).toMatchObject({ kind: "sandbox_failed" });
  });
});

describe("answerKeepingCache after a launch that only read", () => {
  test("gives the launch the tools and the MCP servers of the read", async () => {
    const world = scenario([MAIN, ANSWER], { reviews: true });
    const { session } = world.open();
    await session.read("read", "review");

    await session.answerKeepingCache("report", "review");

    expect(world.requests[1]?.expected).toEqual(world.requests[0]?.expected);
  });

  test("denies the tool calls of a read-only launch", async () => {
    const world = scenario([MAIN, ANSWER], { reviews: true });
    const { session } = world.open();
    await session.read("read", "review");

    await session.answerKeepingCache("report", "review");

    expect([
      world.requests[1]?.readOnly,
      world.requests[1]?.denyToolCalls,
    ]).toEqual([true, true]);
  });

  test("does not count as a launch that reads files", async () => {
    const world = scenario([MAIN, ANSWER], { reviews: true });
    const { session } = world.open();
    await session.read("read", "review");

    await session.answerKeepingCache("report", "review");

    expect(world.reads).toEqual({ begin: 1, end: 1 });
  });

  test("keeps the tools of the read when it asks again", async () => {
    const world = scenario([MAIN, ANSWER, ANSWER], { reviews: true });
    const { session } = world.open();
    await session.read("read", "review");
    await session.answerKeepingCache("report", "review");

    await session.answerKeepingCache("report again", "review");

    expect(world.requests[2]?.expected).toEqual(world.requests[0]?.expected);
  });

  test("gives a secondary session the tools of its read, without a server", async () => {
    const world = scenario([REVIEW, REVIEW]);
    const session = world.open().secondarySession("pre_review");
    await session.read("read", "review");

    await session.answerKeepingCache("report", "review");

    expect(world.requests[1]?.expected).toEqual(world.requests[0]?.expected);
  });

  test("gives only the tools to read when the previous launch is unknown", async () => {
    const world = scenario([MAIN], { reviews: true });

    await world.open().session.answerKeepingCache("report", "review");

    expect(world.requests[0]?.expected.tools).toEqual(["Read", "Grep", "Glob"]);
  });
});

describe("a session that shares the tools of the work with the read", () => {
  const SHARING = { reviews: true, sharing: {} } as const;
  const SHARED_TOOLS = ["Bash", "Edit", "Read", "Grep", "Glob"];

  test("reads the version in the worktree before the read", async () => {
    const world = scenario([MAIN], SHARING);

    await world.open().session.read("read", "review");

    expect(world.versionReads).toEqual(["/data/runs/run-1/worktree"]);
  });

  test("does not read the version when the run does not share", async () => {
    const world = scenario([MAIN], { reviews: true });

    await world.open().session.read("read", "review");

    expect(world.versionReads).toEqual([]);
  });

  test("gives the work after the read the tools of the read", async () => {
    const world = scenario([MAIN, ANSWER], SHARING);
    const { session } = world.open();
    await session.read("read", "review");

    await session.work("run", "review");

    expect(world.requests[1]?.expected.tools).toEqual(SHARED_TOOLS);
  });

  test("keeps the tools after the version became too old", async () => {
    const world = scenario([MAIN, ANSWER], SHARING);
    await world.open().session.read("read", "review");
    world.claude.version = "2.1.200";

    await world.open().session.work("run", "review");

    expect(world.requests[1]?.expected.tools).toEqual(SHARED_TOOLS);
  });

  test("reads with only the tools to read when it reads again with a version that is too old", async () => {
    const world = scenario([MAIN, ANSWER], SHARING);
    await world.open().session.read("read", "review");
    world.claude.version = null;

    await world.open().session.read("go on", "review");

    expect(world.requests[1]?.expected.tools).toEqual(["Read", "Grep", "Glob"]);
  });

  test("gives the work the ordinary tools after a read that did not share", async () => {
    const world = scenario([MAIN, ANSWER], SHARING);
    world.claude.version = null;
    const { session } = world.open();
    await session.read("read", "review");

    await session.work("run", "review");

    expect(world.requests[1]?.expected.tools).toEqual(["Bash", "Edit"]);
  });

  test("reads the cache of the shared launch", async () => {
    const { session } = scenario([MAIN], SHARING).open();
    await session.read("read", "review");

    expect(session.keepsCache("review")).toBe(true);
  });

  test("does not give the shared tools to a run that does not share", async () => {
    const world = scenario([MAIN], { reviews: true });
    world.runLaunches.add(
      {
        runId: "run-1",
        label: "implementing",
        claudeCodeVersion: null,
        initializedAt: NOW,
        telemetryKey: null,
        requestedModel: null,
        requestedEffort: null,
        model: null,
        usedModels: null,
        callTotals: null,
      },
      { sessionId: "main-session", toolSet: "shared" },
    );
    const { session, usage } = world.open();
    usage.recordSession("main-session");

    await session.answerKeepingCache("report", "review");

    expect(world.requests[0]?.expected.tools).toEqual(["Read", "Grep", "Glob"]);
  });

  test("never shares in a secondary session", async () => {
    const world = scenario([REVIEW], SHARING);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.sharesWorkTools).toBeUndefined();
  });

  test("fails when the tracked files changed during the read", async () => {
    const world = scenario([MAIN], {
      reviews: true,
      sharing: { unchanged: [true, false] },
    });

    const error = await caught(world.open().session.read("read", "review"));

    expect(error).toMatchObject({ kind: "extension_mismatch" });
  });
});

describe("keepsCache of createAgentSessions", () => {
  const SAME = { ...DEFAULT_FACTORY_SETTINGS, agentModel: "sonnet" } as const;

  test("is true when no model is chosen for either purpose", () => {
    expect(scenario([]).open().session.keepsCache("text")).toBe(true);
  });

  test("is true when the text model is not overridden", () => {
    expect(scenario([]).open(SAME).session.keepsCache("text")).toBe(true);
  });

  test("is true when the text model is the same as the base model", () => {
    const settings = { ...SAME, textModel: "sonnet" } as const;

    expect(scenario([]).open(settings).session.keepsCache("text")).toBe(true);
  });

  test("is false when the text model differs from the base model", () => {
    const settings = { ...SAME, textModel: "haiku" } as const;

    expect(scenario([]).open(settings).session.keepsCache("text")).toBe(false);
  });

  test("is true for the build purpose itself", () => {
    const settings = { ...SAME, textModel: "haiku" } as const;

    expect(scenario([]).open(settings).session.keepsCache("build")).toBe(true);
  });

  test("is false when the product extension has hooks, even for the same model", () => {
    const record = [
      {
        kind: "hooks",
        name: "hooks/hooks.json",
        stage: "product",
        sha: "abc",
      },
    ] as const;

    expect(scenario([], { record }).open(SAME).session.keepsCache("text")).toBe(
      false,
    );
  });

  test("is true when the extension has parts other than hooks", () => {
    const record = [
      { kind: "skill", name: "deploy", stage: "product", sha: "abc" },
      { kind: "mcp", name: "docs", stage: "repository", sha: "def" },
    ] as const;

    expect(scenario([], { record }).open(SAME).session.keepsCache("text")).toBe(
      true,
    );
  });

  test("is true after a read with the same model", async () => {
    const { session } = scenario([MAIN], { reviews: true }).open(SAME);
    await session.read("read", "review");

    expect(session.keepsCache("review")).toBe(true);
  });

  test("is true for a secondary session after its read", async () => {
    const session = scenario([REVIEW]).open().secondarySession("pre_review");
    await session.read("read", "review");

    expect(session.keepsCache("review")).toBe(true);
  });

  test("is still true when the run was opened again after a stop", async () => {
    const world = scenario([MAIN], { reviews: true });
    await world.open(SAME).session.read("read", "review");

    expect(world.open(SAME).session.keepsCache("review")).toBe(true);
  });

  test("is false when the model was changed while the run was stopped", async () => {
    const world = scenario([MAIN], { reviews: true });
    await world.open(SAME).session.read("read", "review");

    const { session } = world.open({ ...SAME, reviewModel: "haiku" });

    expect(session.keepsCache("review")).toBe(false);
  });

  test("is false after an answer that was asked with no tool", async () => {
    const { session } = scenario([MAIN, ANSWER], { reviews: true }).open(SAME);
    await session.read("read", "review");
    await session.answer("report", "{}", "review");

    expect(session.keepsCache("review")).toBe(false);
  });

  test("is false for a review whose previous launch is unknown", () => {
    const { session } = scenario([], { reviews: true }).open(SAME);

    expect(session.keepsCache("review")).toBe(false);
  });

  test("is false for a secondary session without a previous launch", () => {
    const { secondarySession } = scenario([]).open();

    expect(secondarySession("pre_review").keepsCache("review")).toBe(false);
  });
});

describe("the launch record of createAgentSessions", () => {
  test("records the launch of the main session with the version", async () => {
    const world = scenario([{ ...MAIN, claudeCodeVersion: "2.1.348" }]);

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows()).toEqual([
      {
        runId: "run-1",
        label: "implementing",
        claudeCodeVersion: "2.1.348",
        initializedAt: NOW,
        telemetryKey: "launch-key-1",
        requestedModel: null,
        requestedEffort: null,
        model: null,
        usedModels: null,
        callTotals: [],
      },
    ]);
  });

  test("records a launch whose init event carried no version", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(
      world.runLaunches.rows().map((row) => row.claudeCodeVersion),
    ).toEqual([null]);
  });

  test("records the launch of a secondary session with the name of its role", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.runLaunches.rows().map((row) => row.label)).toEqual([
      "pre_reviewing",
    ]);
  });

  test("records the name that an answer launch was given", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review")
      .answer("review", "{}", "review", "replying");

    expect(world.runLaunches.rows().map((row) => row.label)).toEqual([
      "replying",
    ]);
  });

  test("records the name that a read launch was given", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("design")
      .read("read the screen", "plan", [], "drawing_mockup");

    expect(world.runLaunches.rows().map((row) => row.label)).toEqual([
      "drawing_mockup",
    ]);
  });

  describe("of a run with a launch of each kind", () => {
    async function runAll() {
      const world = scenario([
        { ...MAIN, claudeCodeVersion: "2.1.348" },
        { ...REVIEW, claudeCodeVersion: "2.1.349" },
        { ...ANSWER, claudeCodeVersion: "2.1.349" },
      ]);
      const { session, secondarySession } = world.open();
      await session.work("implement", "build");
      await secondarySession("pre_review").read("review", "review");
      await session.answer("write the pull request text", "{}", "text");
      return world;
    }

    test("records the name that each launch marker carries", async () => {
      const world = await runAll();

      expect(world.runLaunches.rows().map((row) => row.label)).toEqual([
        "implementing",
        "pre_reviewing",
        "implementing",
      ]);
    });

    test("records the version of each launch, in the order they ran", async () => {
      const world = await runAll();

      expect(
        world.runLaunches.rows().map((row) => row.claudeCodeVersion),
      ).toEqual(["2.1.348", "2.1.349", "2.1.349"]);
    });
  });

  test("records no launch that ended before the init event", async () => {
    const world = scenario([{ ...MAIN, beforeInit: true }]);

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows()).toEqual([]);
  });

  test("records a launch once even when the init event arrives twice", async () => {
    const world = scenario([{ ...MAIN, initTwice: true }]);

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows()).toHaveLength(1);
  });

  test("records the session before the launch", async () => {
    const world = scenario([MAIN]);
    const failing = {
      add: () => {
        throw new Error("database is locked");
      },
      recordUsedModels: () => {},
      recordCallTotals: () => {},
      listUntotaledOfRun: () => [],
      findLastOfSession: () => undefined,
    };

    const error = await caught(
      world.open(undefined, failing).session.work("implement", "build"),
    );

    expect([error, world.run().sessionId]).toEqual([
      new Error("database is locked"),
      "main-session",
    ]);
  });
});

describe("the call totals of createAgentSessions", () => {
  const CALL: AgentApiCall = {
    kind: "request",
    sequence: 0,
    occurredAt: NOW.getTime(),
    model: "claude-opus-5-6",
    querySource: "sdk",
    effort: "high",
    agentId: null,
    costUsdMicros: 1200,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    contextWindowSize: null,
    durationMs: null,
    statusCode: null,
    errorType: null,
  };
  const TOTAL = {
    model: "claude-opus-5-6",
    effort: "high",
    requests: 1,
    failures: 0,
    costMicros: 1200,
  };

  test("writes the totals of the records of the launch", async () => {
    const world = scenario([MAIN], {
      listCalls: (runId, key) =>
        runId === "run-1" && key === "launch-key-1" ? [CALL] : [],
    });

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual([
      [TOTAL],
    ]);
  });

  test("reads the records after the connection was closed", async () => {
    const closed: number[] = [];
    const world = scenario([MAIN], {
      listCalls: () => {
        closed.push(world.agentTelemetry.closed().length);
        return [];
      },
    });

    await world.open().session.work("implement", "build");

    expect(closed).toEqual([1]);
  });

  test("writes the totals of a launch that threw", async () => {
    const world = scenario([{ ...MAIN, crashAfterInit: true }], {
      listCalls: () => [CALL],
    });

    await caught(world.open().session.work("implement", "build"));

    expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual([
      [TOTAL],
    ]);
  });

  test("goes on when the records cannot be read, and logs it", async () => {
    const world = scenario([MAIN], {
      listCalls: () => {
        throw new Error("a stored value");
      },
    });

    const outcome = await world.open().session.work("implement", "build");

    expect([outcome.kind, world.logged]).toEqual([
      "completed",
      [
        {
          message: "Failed to record the call totals of a launch of run run-1:",
          error: new NameOnly(new Error("a stored value")),
        },
      ],
    ]);
  });

  // codex は、モデルを呼んだ記録を、起動が終わった後に知らせる。
  describe("for an agent that tells its calls at the end", () => {
    const told = { ...MAIN, calls: [CALL] };

    test("keeps the calls of the launch before it totals them", async () => {
      const kept: AgentApiCall[] = [];
      const world = scenario([told], {
        addCalls: (runId, key, calls) => {
          if (runId === "run-1" && key === "launch-key-1") kept.push(...calls);
        },
        listCalls: () => kept,
      });

      await world.open().session.work("implement", "build");

      expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual([
        [TOTAL],
      ]);
    });

    test("goes on when they cannot be kept, and logs it", async () => {
      const world = scenario([told], {
        addCalls: () => {
          throw new Error("a stored value");
        },
      });

      const outcome = await world.open().session.work("implement", "build");

      expect([outcome.kind, world.logged]).toEqual([
        "completed",
        [
          {
            message: "Failed to record the calls of a launch of run run-1:",
            error: new NameOnly(new Error("a stored value")),
          },
        ],
      ]);
    });

    test.each([
      ["it has no connection", told, { telemetryFails: "open" }],
      ["there is none", { ...MAIN, calls: [] }, {}],
      ["it tells none", MAIN, {}],
    ] as const)("keeps nothing when %s", async (_case, reply, options) => {
      let kept = 0;
      const world = scenario([reply], {
        ...options,
        addCalls: () => {
          kept += 1;
        },
      });

      await world.open().session.work("implement", "build");

      expect(kept).toBe(0);
    });
  });

  test("leaves a launch without a connection untotaled", async () => {
    const world = scenario([MAIN], { telemetryFails: "open" });

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows().map((row) => row.callTotals)).toEqual([
      null,
    ]);
  });
});

// codex は、枠が戻る時刻を、claude の上限の知らせとは別に持つ。
test.each([
  ["as codex tells", new Date("2026-12-14T05:00:00.000Z")],
  ["unknown when nothing tells it", undefined],
])(
  "a launch at the usage limit ends with the reset %s",
  async (_case, usageResetsAt) => {
    const world = scenario([
      {
        ...MAIN,
        stop: "usage_limited",
        ...(usageResetsAt === undefined ? {} : { usageResetsAt }),
      },
    ]);

    const error = await caught(world.open().session.work("implement", "build"));

    expect([
      error instanceof UsageLimitReached,
      error instanceof UsageLimitReached && error.resetsAt,
    ]).toEqual([true, usageResetsAt ?? null]);
  },
);

describe("the telemetry connection of createAgentSessions", () => {
  test("hands the agent the endpoint and the token of the connection", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.requests[0]?.telemetry).toEqual({
      endpoint: "http://127.0.0.1:23500/agent-telemetry",
      token: "token-1",
    });
  });

  test("opens the connection for the run with the key of the launch", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.agentTelemetry.opened().map(({ launch }) => launch)).toEqual([
      { runId: "run-1", launchKey: "launch-key-1" },
    ]);
  });

  test("writes the key of the connection in the launch record", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.runLaunches.rows().map((row) => row.telemetryKey)).toEqual([
      "launch-key-1",
    ]);
  });

  test("passes the key of the connection to the runner for the launch marker", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.requests[0]?.launchKey).toBe("launch-key-1");
  });

  test("opens a new connection for each launch", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement", "build");
    await secondarySession("pre_review").read("review", "review");
    await session.answer("write the pull request text", "{}", "text");

    expect(world.runLaunches.rows().map((row) => row.telemetryKey)).toEqual([
      "launch-key-1",
      "launch-key-2",
      "launch-key-3",
    ]);
  });

  test("gives each launch a token of its own", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session } = world.open();
    await session.work("implement", "build");
    await session.answer("write the pull request text", "{}", "text");

    expect(world.requests.map((request) => request.telemetry?.token)).toEqual([
      "token-1",
      "token-2",
    ]);
  });

  test("closes the connection when the launch has ended", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.agentTelemetry.closed().map(({ token }) => token)).toEqual([
      "token-1",
    ]);
  });

  test("closes the connection of a launch that stopped on its limit", async () => {
    const world = scenario([{ ...MAIN, stop: "budget_exceeded" }]);

    await caught(world.open().session.work("implement", "build"));

    expect(world.agentTelemetry.closed().map(({ token }) => token)).toEqual([
      "token-1",
    ]);
  });

  test("closes the connection when the agent throws", async () => {
    const world = scenario([{ ...MAIN, crash: true }]);

    await caught(world.open().session.work("implement", "build"));

    expect(world.agentTelemetry.closed().map(({ token }) => token)).toEqual([
      "token-1",
    ]);
  });

  test("closes the connection when recording the launch fails", async () => {
    const world = scenario([MAIN]);
    const failing = {
      add: () => {
        throw new Error("database is locked");
      },
      recordUsedModels: () => {},
      recordCallTotals: () => {},
      listUntotaledOfRun: () => [],
      findLastOfSession: () => undefined,
    };

    await caught(
      world.open(undefined, failing).session.work("implement", "build"),
    );

    expect(world.agentTelemetry.closed().map(({ token }) => token)).toEqual([
      "token-1",
    ]);
  });

  test("opens no connection when the extension changed before the launch", async () => {
    const world = scenario([MAIN], { changedExtension: "instructions.md" });

    await caught(world.open().session.work("implement", "build"));

    expect(world.agentTelemetry.opened()).toEqual([]);
  });
});

describe("a telemetry connection that cannot be opened or closed", () => {
  test.each(["keys", "open"] as const)(
    "launches without a target when %s fails",
    async (telemetryFails) => {
      const world = scenario([MAIN], { telemetryFails });

      await world.open().session.work("implement", "build");

      expect(world.requests[0]?.telemetry).toBeNull();
    },
  );

  test.each(["keys", "open"] as const)(
    "completes the launch when %s fails",
    async (telemetryFails) => {
      const world = scenario([MAIN], { telemetryFails });

      const outcome = await world.open().session.work("implement", "build");

      expect(outcome.kind).toBe("completed");
    },
  );

  test.each(["keys", "open"] as const)(
    "writes no key in the launch record when %s fails",
    async (telemetryFails) => {
      const world = scenario([MAIN], { telemetryFails });

      await world.open().session.work("implement", "build");

      expect(world.runLaunches.rows().map((row) => row.telemetryKey)).toEqual([
        null,
      ]);
    },
  );

  test.each(["keys", "open"] as const)(
    "passes no key to the runner when %s fails",
    async (telemetryFails) => {
      const world = scenario([MAIN], { telemetryFails });

      await world.open().session.work("implement", "build");

      expect(world.requests[0]?.launchKey).toBeNull();
    },
  );

  test.each(["keys", "open"] as const)(
    "logs the failure of %s once, with the run",
    async (telemetryFails) => {
      const world = scenario([MAIN], { telemetryFails });

      await world.open().session.work("implement", "build");

      expect(world.logged).toEqual([
        {
          message:
            "Failed to open the telemetry connection of run run-1; launching without it:",
          error: new Error(`${telemetryFails} failed`),
        },
      ]);
    },
  );

  test("closes nothing when no connection was opened", async () => {
    const world = scenario([MAIN], { telemetryFails: "open" });

    await world.open().session.work("implement", "build");

    expect(world.agentTelemetry.closed()).toEqual([]);
  });

  test("returns the outcome of the launch when closing fails", async () => {
    const world = scenario([MAIN], { telemetryFails: "close" });

    const outcome = await world.open().session.work("implement", "build");

    expect(outcome.kind).toBe("completed");
  });

  test("logs the failure of closing", async () => {
    const world = scenario([MAIN], { telemetryFails: "close" });

    await world.open().session.work("implement", "build");

    expect(world.logged).toEqual([
      {
        message: "Failed to close the telemetry connection of run run-1:",
        error: new Error("close failed"),
      },
    ]);
  });

  test("lets the failure of the agent out when closing also fails", async () => {
    const world = scenario([{ ...MAIN, crash: true }], {
      telemetryFails: "close",
    });

    expect(
      await caught(world.open().session.work("implement", "build")),
    ).toEqual(new Error("agent crashed"));
  });

  test("does not put the token in the log", async () => {
    const world = scenario([MAIN], { telemetryFails: "close" });

    await world.open().session.work("implement", "build");

    // 文と例外の両方を、中身ごと文字にして調べる。例外の中身は、JSON にすると消えるため、`Bun.inspect` を使う。
    expect(Bun.inspect(world.logged)).not.toContain("token-1");
  });

  describe("the model of a session that goes on after a stop", () => {
    const CLAUDE = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
    } as const;
    const CODEX = { ...CLAUDE, reviewModel: "gpt-6-luna" } as const;

    test.each([
      ["codex", CODEX, CLAUDE, "gpt-6-luna"],
      ["claude", CLAUDE, CODEX, "opus"],
    ] as const)(
      "stays with %s after the settings changed",
      async (_, before, after, model) => {
        const world = scenario([REVIEW, REVIEW]);
        await world
          .open(before)
          .secondarySession("pre_review")
          .read("read", "review");

        const session = world.open(after).secondarySession("pre_review");
        await session.read("go on", "review");

        expect(world.requests.map((request) => request.model)).toEqual([
          model,
          model,
        ]);
      },
    );

    test("follows the settings again in a new session", async () => {
      const world = scenario([REVIEW, REVIEW]);
      await world
        .open(CLAUDE)
        .secondarySession("pre_review")
        .read("read", "review");

      await world
        .open(CODEX)
        .secondarySession("pre_review", { fresh: true })
        .read("read again", "review");

      expect(world.requests[1]?.model).toBe("gpt-6-luna");
    });

    test("reads the cache of the model that the session began with", async () => {
      const world = scenario([REVIEW]);
      await world
        .open(CODEX)
        .secondarySession("pre_review")
        .read("read", "review");

      expect(
        world.open(CLAUDE).secondarySession("pre_review").keepsCache("review"),
      ).toBe(true);
    });
  });

  describe("the record of the model", () => {
    const HAIKU = { ...DEFAULT_FACTORY_SETTINGS, agentModel: "haiku" } as const;

    test("records the model that was asked for and the one that init reported", async () => {
      const world = scenario([{ ...MAIN, model: "claude-haiku-5-5" }]);

      await world.open(HAIKU).session.work("implement", "build");

      expect(
        world.runLaunches
          .rows()
          .map((row) => [row.requestedModel, row.model, row.requestedEffort]),
      ).toEqual([["haiku", "claude-haiku-5-5", null]]);
    });

    test("records the effort that was asked for", async () => {
      const world = scenario([MAIN]);

      await world
        .open({ ...HAIKU, agentEffort: "low" })
        .session.work("implement", "build");

      expect(
        world.runLaunches.rows().map((row) => row.requestedEffort),
      ).toEqual(["low"]);
    });

    test("writes the models that the result reported when the launch ends", async () => {
      const world = scenario([{ ...MAIN, usedModels: ["claude-haiku-5-5"] }]);

      await world.open(HAIKU).session.work("implement", "build");

      expect(world.runLaunches.rows().map((row) => row.usedModels)).toEqual([
        ["claude-haiku-5-5"],
      ]);
    });

    test("writes the models of a launch that ended on the budget", async () => {
      const world = scenario([
        {
          ...MAIN,
          stop: "budget_exceeded",
          usedModels: ["claude-haiku-5-5"],
        },
      ]);

      await caught(world.open(HAIKU).session.work("implement", "build"));

      expect(world.runLaunches.rows().map((row) => row.usedModels)).toEqual([
        ["claude-haiku-5-5"],
      ]);
    });

    test("leaves the models unknown when the result did not tell them", async () => {
      const world = scenario([MAIN]);

      await world.open(HAIKU).session.work("implement", "build");

      expect(world.runLaunches.rows().map((row) => row.usedModels)).toEqual([
        null,
      ]);
    });

    test("leaves the models unknown when the result told an empty list", async () => {
      const world = scenario([{ ...MAIN, usedModels: [] }]);

      await world.open(HAIKU).session.work("implement", "build");

      expect(world.runLaunches.rows().map((row) => row.usedModels)).toEqual([
        null,
      ]);
    });

    test("does not fail the launch when the models cannot be written", async () => {
      const world = scenario([{ ...MAIN, usedModels: ["claude-haiku-5-5"] }]);
      const failing = {
        ...world.runLaunches,
        recordUsedModels: () => {
          throw new Error("disk full");
        },
      };

      const outcome = await world
        .open(HAIKU, failing)
        .session.work("implement", "build");

      expect(outcome.kind).toBe("completed");
    });

    test("logs the failure to write the models", async () => {
      const world = scenario([{ ...MAIN, usedModels: ["claude-haiku-5-5"] }]);
      const failing = {
        ...world.runLaunches,
        recordUsedModels: () => {
          throw new Error("disk full");
        },
      };

      await world.open(HAIKU, failing).session.work("implement", "build");

      expect(world.logged).toEqual([
        {
          message:
            "Failed to record the models that a launch of run run-1 called:",
          error: new Error("disk full"),
        },
      ]);
    });

    test("writes no models for a launch that never reached system/init", async () => {
      const world = scenario([
        { ...MAIN, beforeInit: true, usedModels: ["claude-haiku-5-5"] },
      ]);

      await world.open(HAIKU).session.work("implement", "build");

      expect(world.runLaunches.rows()).toEqual([]);
    });
  });

  describe("the model and the effort", () => {
    const CHOSEN = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      agentEffort: "high",
      planModel: "haiku",
      reviewModel: "sonnet",
      textModel: "fable",
    } as const;

    function choiceOf(world: ReturnType<typeof scenario>) {
      return [world.requests[0]?.model, world.requests[0]?.effort];
    }

    test("passes nothing when none is chosen", async () => {
      const world = scenario([MAIN]);

      await world.open().session.work("implement", "build");

      expect(choiceOf(world)).toEqual([null, null]);
    });

    test("passes the base choice for the build purpose", async () => {
      const world = scenario([MAIN]);

      await world.open(CHOSEN).session.work("implement", "build");

      expect(choiceOf(world)).toEqual(["opus", "high"]);
    });

    test("passes the choice of the plan purpose", async () => {
      const world = scenario([MAIN]);

      await world.open(CHOSEN).session.read("plan", "plan");

      expect(choiceOf(world)).toEqual(["haiku", "high"]);
    });

    test("passes the choice of the review purpose", async () => {
      const world = scenario([MAIN]);

      await world.open(CHOSEN).session.work("execute", "review");

      expect(choiceOf(world)).toEqual(["sonnet", "high"]);
    });

    test("passes the choice of the text purpose", async () => {
      const world = scenario([MAIN]);

      await world.open(CHOSEN).session.answer("write", "{}", "text");

      expect(choiceOf(world)).toEqual(["fable", "high"]);
    });

    test("takes the choice from the purpose, not from the way the launch is made", async () => {
      const world = scenario([MAIN]);

      await world.open(CHOSEN).session.answer("report", "{}", "build");

      expect(choiceOf(world)).toEqual(["opus", "high"]);
    });

    test("passes the base model to a build launch that follows a text launch", async () => {
      const world = scenario([MAIN, MAIN]);
      const { session } = world.open(CHOSEN);

      await session.answer("write", "{}", "text");
      await session.work("implement", "build");

      expect(world.requests.map((request) => request.model)).toEqual([
        "fable",
        "opus",
      ]);
    });

    test("passes the choice of the role of a secondary session", async () => {
      const world = scenario([MAIN]);

      await world
        .open(CHOSEN)
        .secondarySession("pre_review")
        .read("review", launchPurposeOfRole("pre_review"));

      expect(choiceOf(world)).toEqual(["sonnet", "high"]);
    });

    test("keeps one choice through the read and the answer of a role", async () => {
      const world = scenario([REVIEW, REVIEW]);
      const purpose = launchPurposeOfRole("design");
      const secondary = world.open(CHOSEN).secondarySession("design");

      await secondary.read("read", purpose);
      await secondary.answer("write", "{}", purpose);

      expect(world.requests.map((request) => request.model)).toEqual([
        "haiku",
        "haiku",
      ]);
    });
  });
});

describe("work with a launch label of createAgentSessions", () => {
  test("names the launch with the label that the caller gave", async () => {
    const world = scenario([MAIN]);

    await world
      .open()
      .session.work("fix the findings", "build", "fixing_findings");

    expect(world.requests[0]?.launchLabel).toBe("fixing_findings");
  });

  test("names the launch with the phase of the run when no label is given", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.requests[0]?.launchLabel).toBe("implementing");
  });
});

describe("cappedSession of createAgentSessions", () => {
  const CAP = { budgetUsd: 1.5, timeMs: 15 * MS_PER_MINUTE };

  test("continues the session of the main session", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");

    await cappedSession(CAP).work("fix", "build", "fixing_findings");

    expect(world.requests[1]?.resumeSessionId).toBe("main-session");
  });

  test("hands the cap to the agent when the cap is smaller than what the run has left", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");

    await cappedSession(CAP).work("fix", "build", "fixing_findings");

    expect(world.requests[1]?.budgetUsd).toBe(1.5);
  });

  test("counts what the stage used against the cap of the stage", async () => {
    const world = scenario([MAIN, ANSWER, ANSWER]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");
    const capped = cappedSession(CAP);
    await capped.work("fix", "build", "fixing_findings");

    await capped.work("fix again", "build", "fixing_findings");

    expect(world.requests[2]?.budgetUsd).toBe(1);
  });

  test("throws the cap error when the stage used up its cap", async () => {
    const world = scenario([MAIN, { ...ANSWER, totalCostUsd: 3 }]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");
    const capped = cappedSession(CAP);
    await capped.work("fix", "build", "fixing_findings");

    expect(await caught(capped.work("again", "build"))).toBeInstanceOf(
      SessionCapReached,
    );
  });

  test("throws the cap error when the agent stopped at the cap of the stage", async () => {
    const world = scenario([
      MAIN,
      { ...MAIN, stop: "budget_exceeded", durationMs: 10 },
    ]);
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");

    expect(
      await caught(cappedSession(CAP).work("fix", "build", "fixing_findings")),
    ).toMatchObject({ role: "fix_findings", limit: "budget" });
  });

  test("keeps the last sentence of the capped session for the main session", async () => {
    const world = scenario([MAIN, ANSWER]);
    const { cappedSession } = world.open();
    await cappedSession(CAP).work("fix", "build", "fixing_findings");

    expect(world.completed).toEqual(["answer of main-session"]);
  });

  test.each(["look_at_screens", "look_in_fix"] as const)(
    "keeps the last sentence of the work over a look at the screens (%s)",
    async (stage) => {
      const world = scenario([MAIN, ANSWER]);
      const { cappedSession } = world.open();
      await cappedSession(CAP, stage).work("look", "build");

      expect(world.completed).toEqual([]);
    },
  );
});

describe("the images of the item in createAgentSessions", () => {
  const PATH = "/data/runs/run-1/images/image-1.png";
  const IMAGES: RunImages = {
    files: [{ number: 1, path: PATH, sourceUrl: null, fromParent: false }],
    missing: [],
  };
  // 画像の場所を伝えた起動か。頼みの順に並べる。
  const told = (world: ReturnType<typeof scenario>) =>
    world.requests.map(({ prompt }) => prompt.includes(PATH));

  test("leave the prompt as it is when the item has none", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement", "build");

    expect(world.requests[0]?.prompt).toBe("implement");
  });

  test("follow the prompt of the first launch of a session, and not the later ones", async () => {
    const world = scenario([MAIN, MAIN], { images: IMAGES });
    const { session } = world.open();

    await session.work("implement", "build");
    await session.work("go on", "build");

    expect(told(world)).toEqual([true, false]);
  });

  test("follow the first prompt again when the flow starts over on the same session", async () => {
    const world = scenario([MAIN, MAIN], { images: IMAGES });
    await world.open().session.work("implement", "build");

    await world.open().session.work("continue", "build");

    expect([world.requests[1]?.resumeSessionId, told(world)]).toEqual([
      "main-session",
      [true, true],
    ]);
  });

  test("are told once to the main session and the capped one that continues it", async () => {
    const world = scenario([MAIN, ANSWER], { images: IMAGES });
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");

    await cappedSession({ budgetUsd: 1, timeMs: MS_PER_MINUTE }).work(
      "fix",
      "build",
    );

    expect(told(world)).toEqual([true, false]);
  });

  test("are told again when the launch ended before the session began", async () => {
    const world = scenario([{ ...MAIN, beforeInit: true, crash: true }, MAIN], {
      images: IMAGES,
    });
    const { session } = world.open();
    await caught(session.work("implement", "build"));

    await session.work("implement", "build");

    expect(told(world)).toEqual([true, true]);
  });

  test("are told to a secondary session, and may be read by its launch", async () => {
    const world = scenario([REVIEW], { images: IMAGES });

    await world
      .open()
      .secondarySession("pre_review")
      .read("review", "review", ["/data/runs/run-1/pre-pr-review.patch"]);

    expect([told(world), world.requests[0]?.readableFiles]).toEqual([
      [true],
      ["/data/runs/run-1/pre-pr-review.patch", PATH],
    ]);
  });

  test("may be read by the first read launch without other files", async () => {
    const world = scenario([REVIEW], { images: IMAGES });

    await world.open().secondarySession("pre_review").read("review", "review");

    expect(world.requests[0]?.readableFiles).toEqual([PATH]);
  });

  test("are not told to a launch that has no tools", async () => {
    const world = scenario([MAIN], { images: IMAGES });

    await world.open().session.answer("write the text", "{}", "text");

    expect(world.requests.map(({ prompt }) => prompt)).toEqual([
      "write the text",
    ]);
  });

  test("are told to the work that follows a launch without tools on the same session", async () => {
    const world = scenario([MAIN, MAIN], { images: IMAGES });
    const { session } = world.open();

    await session.answer("write the text", "{}", "text");
    await session.work("implement", "build");

    expect([world.requests[1]?.resumeSessionId, told(world)]).toEqual([
      "main-session",
      [false, true],
    ]);
  });

  test("are not told to a launch whose tool calls are all denied", async () => {
    const world = scenario([MAIN, ANSWER], { images: IMAGES });
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answerKeepingCache("write the text", "text");

    expect(world.requests[1]?.prompt).toBe("write the text");
  });

  test("are told with the reason when they could not be handed over", async () => {
    const world = scenario([MAIN], {
      images: { files: [], missing: [{ reason: "too_large", count: 2 }] },
    });

    await world.open().session.work("implement", "build");

    expect(world.requests[0]?.prompt).toContain("大きすぎる2");
  });
});

describe("the conditions of the item in createAgentSessions", () => {
  const prompts = (world: ReturnType<typeof scenario>) =>
    world.requests.map(({ prompt }) => prompt);

  test("are not read before the session began", async () => {
    const world = scenario([MAIN], { summaries: [1] });

    await world.open().session.work("implement", "build");

    expect([prompts(world), world.summaryQueries]).toEqual([["implement"], []]);
  });

  test("leave the prompt as it is while the session was not summarised", async () => {
    const world = scenario([MAIN, MAIN], { summaries: [0] });
    const { session } = world.open();
    await session.work("implement", "build");

    await session.work("fix", "build");

    expect(prompts(world)).toEqual(["implement", "fix"]);
  });

  test("come before the prompt of the first launch after a summary", async () => {
    const world = scenario([MAIN, MAIN], { summaries: [1] });
    const { session } = world.open();
    await session.work("implement", "build");

    await session.work("fix", "build");

    expect(prompts(world)).toEqual(["implement", "the conditions\n\nfix"]);
  });

  test("are given once for one summary", async () => {
    const world = scenario([MAIN, MAIN, MAIN], { summaries: [1, 1] });
    const { session } = world.open();
    await session.work("implement", "build");
    await session.work("fix", "build");

    await session.work("fix again", "build");

    expect(prompts(world).at(-1)).toBe("fix again");
  });

  test("are given again after another summary", async () => {
    const world = scenario([MAIN, MAIN, MAIN], { summaries: [1, 2] });
    const { session } = world.open();
    await session.work("implement", "build");
    await session.work("fix", "build");

    await session.work("fix again", "build");

    expect(prompts(world).at(-1)).toBe("the conditions\n\nfix again");
  });

  test("are given again when the launch ended before the session went on", async () => {
    const world = scenario(
      [MAIN, { ...MAIN, beforeInit: true, crash: true }, MAIN],
      { summaries: [1, 1] },
    );
    const { session } = world.open();
    await session.work("implement", "build");
    await caught(session.work("fix", "build"));

    await session.work("fix", "build");

    expect(prompts(world).at(-1)).toBe("the conditions\n\nfix");
  });

  test("are given once to the main session and the capped one that continues it", async () => {
    const world = scenario([MAIN, MAIN, ANSWER], { summaries: [1, 1] });
    const { session, cappedSession } = world.open();
    await session.work("implement", "build");
    await cappedSession({ budgetUsd: 1, timeMs: MS_PER_MINUTE }).work(
      "fix the findings",
      "build",
    );

    await session.answerKeepingCache("write the text", "text");

    expect(prompts(world)).toEqual([
      "implement",
      "the conditions\n\nfix the findings",
      "write the text",
    ]);
  });

  test("reach a launch that only answers", async () => {
    const world = scenario([MAIN, ANSWER], { summaries: [1] });
    const { session } = world.open();
    await session.work("implement", "build");

    await session.answerKeepingCache("write the text", "text");

    expect(prompts(world).at(-1)).toBe("the conditions\n\nwrite the text");
  });

  test("are given after the run was paused and resumed", async () => {
    const world = scenario([MAIN, MAIN], { summaries: [1] });
    await world.open().session.work("implement", "build");

    await world.open().session.work("continue", "build");

    expect(prompts(world).at(-1)).toBe("the conditions\n\ncontinue");
  });

  test("are not given to a secondary session", async () => {
    const world = scenario([REVIEW, REVIEW], { summaries: [1] });
    const session = world.open().secondarySession("pre_review");
    await session.read("review", "review");

    await session.read("review again", "review");

    expect(prompts(world)).toEqual(["review", "review again"]);
  });

  test("do not stop the launch when the summaries cannot be counted", async () => {
    const world = scenario([MAIN, MAIN], {
      summaries: [new Error("unreadable log")],
    });
    const { session } = world.open();
    await session.work("implement", "build");

    await session.work("fix", "build");

    expect([
      prompts(world).at(-1),
      world.logged.map((one) => one.message),
    ]).toEqual([
      "fix",
      ["Failed to give the conditions of run run-1 again after a summary:"],
    ]);
  });
});
