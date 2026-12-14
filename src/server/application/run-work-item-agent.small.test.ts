import { describe, expect, test } from "bun:test";

import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { Run } from "@/server/application/ports/run-repository";
import { createRunControl } from "@/server/application/run-control";
import { createAgentSessions } from "@/server/application/run-work-item-agent";
import { MS_PER_MINUTE } from "@/server/application/run-work-item-context";
import {
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-14T00:00:00.000Z");

type Reply = {
  readonly sessionId: string;
  readonly totalCostUsd: number;
  readonly durationMs: number;
};

// 実行と、主のセッションのほかに持つセッションを、メモリの保存先に持つ。
// `open` は、流れを始めるたびに呼ぶ。一時停止の後の再開は、保存先の行から、使用量とセッションを作り直す。
// 偽のエージェントは、続けるセッションの ID を渡されなければ、`replies` の次の答えの ID で新しく始める。
// 渡されれば、その ID のセッションを続ける。費用は、`replies` の次の答えの値を、セッションの合計として知らせる。
function scenario(replies: readonly Reply[]) {
  let run: Run = fakeContext(NOW).run;
  const runSessions = createFakeRunSessions();
  const requests: AgentRequest[] = [];
  const completed: string[] = [];
  const reads = { begin: 0, end: 0 };
  let next = 0;
  const agent = {
    run: async (request: AgentRequest): Promise<AgentOutcome> => {
      requests.push(request);
      const reply = replies[next];
      next += 1;
      if (reply === undefined) throw new Error("no reply is left");
      const sessionId = request.resumeSessionId ?? reply.sessionId;
      request.onInit(sessionId);
      return {
        kind: "completed",
        sessionId,
        totalCostUsd: reply.totalCostUsd,
        resultText: `answer of ${sessionId}`,
        structuredOutput: null,
        durationMs: reply.durationMs,
        rateLimit: null,
      };
    },
  };
  const open = (settings = DEFAULT_FACTORY_SETTINGS) => {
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
      { run, settings, worktree: "/data/runs/run-1/worktree", stop },
    );
    const sessions = createAgentSessions(
      { agent, status: { recordRateLimit: () => {} } },
      {
        usage,
        cwd: "/data/runs/run-1/worktree",
        extensions: {
          dir: "/data/runs/run-1/ext",
          expected: {
            tools: ["Bash", "Edit"],
            disallowedTools: [],
            mcpServers: [],
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
          },
          record: [],
          findChange: async () => undefined,
        },
        logFile: "/data/runs/run-1/agent.jsonl",
        phase: () => "implementing",
        stop,
        onWorkCompleted: (resultText) => completed.push(resultText),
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
const ANSWER: Reply = { ...MAIN, totalCostUsd: 1.5, durationMs: 200 };

describe("createAgentSessions", () => {
  test("resumes the main session after a secondary session ran", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement");
    await secondarySession("pre_review").read("review");

    await session.answer("write the pull request text", "{}");

    expect(world.requests[2]?.resumeSessionId).toBe("main-session");
  });

  test("starts a secondary session without the main session", async () => {
    const world = scenario([MAIN, REVIEW]);
    const { session, secondarySession } = world.open();
    await session.work("implement");

    await secondarySession("pre_review").read("review");

    expect(world.requests[1]?.resumeSessionId).toBeNull();
  });

  test("keeps the session id of the run on the main session", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement");
    await secondarySession("pre_review").read("review");
    await session.answer("write the pull request text", "{}");

    expect(world.run().sessionId).toBe("main-session");
  });

  test("keeps the session id of the secondary session in its own row", async () => {
    const world = scenario([MAIN, REVIEW]);
    const { session, secondarySession } = world.open();
    await session.work("implement");

    await secondarySession("pre_review").read("review");

    expect(world.runSessions.rows()).toEqual([
      {
        runId: "run-1",
        role: "pre_review",
        sessionId: "review-session",
        costUsd: 0.4,
        activeMs: 3000,
      },
    ]);
  });

  test("adds up the cost of every session to the cost of the run", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement");
    await secondarySession("pre_review").read("review");

    await session.answer("write the pull request text", "{}");

    expect(world.run().costUsd).toBe(1.9);
  });

  test("adds up the time of every session to the time of the run", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const { session, secondarySession } = world.open();
    await session.work("implement");
    await secondarySession("pre_review").read("review");

    await session.answer("write the pull request text", "{}");

    expect(world.run().activeMs).toBe(3300);
  });

  test("resumes the main session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement");
    await first.secondarySession("pre_review").read("review");

    await world.open().session.answer("write the pull request text", "{}");

    expect(world.requests[2]?.resumeSessionId).toBe("main-session");
  });

  test("resumes the secondary session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, REVIEW]);
    const first = world.open();
    await first.session.work("implement");
    await first.secondarySession("pre_review").read("review");

    await world.open().secondarySession("pre_review").read("go on");

    expect(world.requests[2]?.resumeSessionId).toBe("review-session");
  });

  test("keeps both costs after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement");
    await first.secondarySession("pre_review").read("review");

    await world.open().session.answer("write the pull request text", "{}");

    expect(world.run().costUsd).toBe(1.9);
  });

  test("keeps the cost of the secondary session after the run was paused and resumed", async () => {
    const world = scenario([MAIN, REVIEW, ANSWER]);
    const first = world.open();
    await first.session.work("implement");
    await first.secondarySession("pre_review").read("review");

    await world.open().session.answer("write the pull request text", "{}");

    expect(world.runSessions.rows()[0]?.costUsd).toBe(0.4);
  });

  test("does not keep the last sentence of a secondary session for the stop that waits for input", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").work("review");

    expect(world.completed).toEqual([]);
  });

  test("keeps the last sentence of the main session for the stop that waits for input", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement");

    expect(world.completed).toEqual(["answer of main-session"]);
  });

  test("does not write the checks of the read places for a secondary session", async () => {
    const world = scenario([REVIEW]);

    await world.open().secondarySession("pre_review").read("review");

    expect(world.reads).toEqual({ begin: 0, end: 0 });
  });

  test("passes the budget of the cap to a launch of the secondary session", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review", { budgetUsd: 2 })
      .read("review");

    expect(world.requests[0]?.budgetUsd).toBe(2);
  });

  test("passes the time of the cap to a launch of the secondary session", async () => {
    const world = scenario([REVIEW]);

    await world
      .open()
      .secondarySession("pre_review", { timeMs: 90_000 })
      .read("review");

    expect(world.requests[0]?.timeoutMs).toBe(90_000);
  });

  test("passes the budget and the time left of the run to a launch of the main session", async () => {
    const world = scenario([MAIN]);

    await world.open().session.work("implement");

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
    await session.work("implement");
    await secondarySession("pre_review").read("review");

    await session.answer("write the pull request text", "{}");

    expect(world.requests[2]?.budgetUsd).toBe(
      DEFAULT_FACTORY_SETTINGS.budgetUsd - 1.4,
    );
  });
});
