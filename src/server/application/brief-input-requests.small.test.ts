import { describe, expect, test } from "bun:test";

import { createBriefInputRequests } from "@/server/application/brief-input-requests";
import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { ToollessJudgementDeps } from "@/server/application/toolless-judgement";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import type { InputBrief } from "@/server/domain/input-brief";
import type { InputRequest } from "@/server/domain/input-request";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-31T00:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  status: "awaiting_input",
  createdAt: AT,
  updatedAt: AT,
  position: 0,
  effectiveProductId: null,
};

const BRIEF: InputBrief = {
  kind: "settled",
  headline: "It was already fixed.",
  facts: [],
  questions: [],
};

const stopOf = (id: string, changed: Partial<InputRequest> = {}) =>
  ({
    id,
    workItemId: `item-${id}`,
    runId: `run-${id}`,
    failureKind: "no_commits",
    facts: null,
    factsUnreadable: false,
    brief: null,
    agentMessage: `The words of ${id}`,
    agentMessageTruncated: false,
    askedAt: AT,
    note: null,
    answeredAt: null,
    answeredEntry: null,
    continuationRunId: null,
    closedAt: null,
    ...changed,
  }) satisfies InputRequest;

function setUp(
  stops: readonly InputRequest[],
  options: {
    readonly deps?: Partial<ToollessJudgementDeps>;
    /** 答えの形が合わないか。 */
    readonly unreadable?: boolean;
    /** 要点を書く所が、例外を投げるか。 */
    readonly writeFails?: boolean;
    /** エージェントが動いている間に、止める合図を出すか。 */
    readonly abortWhileRunning?: boolean;
  } = {},
) {
  const requests: AgentRequest[] = [];
  const recorded: (readonly [string, InputBrief])[] = [];
  const logged: string[] = [];
  const abort = new AbortController();
  const outcome: AgentOutcome = {
    kind: "completed",
    sessionId: "session",
    totalCostUsd: 0.05,
    resultText: "The words of the agent",
    structuredOutput: BRIEF,
    durationMs: 10,
    rateLimit: null,
  };
  const brief = createBriefInputRequests({
    ...createToollessDepsForTest({
      agent: {
        async run(request) {
          requests.push(request);
          if (options.abortWhileRunning === true) abort.abort();
          return outcome;
        },
      },
      ...options.deps,
    }),
    inputRequests: {
      listUnanswered: () => stops,
      recordBrief: (id, written) => {
        if (options.writeFails === true) throw new Error("The disk is full");
        recorded.push([id, written]);
      },
    },
    inputBriefFormat: {
      jsonSchema: '{"title":"brief"}',
      parse: () => (options.unreadable === true ? undefined : BRIEF),
    },
    ids: { generate: () => "n1" },
    log: (message) => logged.push(message),
  });
  return { round: () => brief(abort.signal), requests, recorded, logged };
}

describe("createBriefInputRequests", () => {
  test("writes a brief for every stop that waits for an answer", async () => {
    const { round, recorded } = setUp([stopOf("1"), stopOf("2")]);

    await round();

    expect(recorded).toEqual([
      ["1", BRIEF],
      ["2", BRIEF],
    ]);
  });

  test("shows the agent the title of the item and the last message", async () => {
    const { round, requests } = setUp([stopOf("1")], {
      deps: {
        workItems: {
          findById: (id) => ({ ...ITEM, title: `The title of ${id}` }),
        },
      },
    });

    await round();

    expect(requests[0]?.prompt).toMatch(
      /The title of item-1[\s\S]*The words of 1/,
    );
  });

  test.each<[string, Partial<InputRequest>]>([
    ["already has a brief", { brief: BRIEF }],
    ["has no last message", { agentMessage: null }],
  ])("does not ask about a stop that %s", async (_name, changed) => {
    const { round, requests } = setUp([stopOf("1", changed)]);

    await round();

    expect(requests).toEqual([]);
  });

  test("asks only once about a stop whose answer could not be read", async () => {
    const { round, requests, recorded } = setUp([stopOf("1")], {
      unreadable: true,
    });

    await round();
    await round();

    expect([requests.length, recorded]).toEqual([1, []]);
  });

  test("asks only once about a stop whose brief could not be written", async () => {
    const { round, requests } = setUp([stopOf("1")], { writeFails: true });

    await round().catch(() => undefined);
    await round();

    expect(requests).toHaveLength(1);
  });

  test("asks again in a later round when the factory was on hold, and leaves no line in the log", async () => {
    let held = true;
    const { round, requests, logged } = setUp([stopOf("1")], {
      deps: { hold: { active: () => held } },
    });

    await round();
    const before = [requests.length, logged.length];
    held = false;
    await round();

    expect([before, requests.length]).toEqual([[0, 0], 1]);
  });

  test("goes on to no other stop after the signal to stop", async () => {
    const { round, requests } = setUp([stopOf("1"), stopOf("2")], {
      abortWhileRunning: true,
    });

    await round();

    expect(requests).toHaveLength(1);
  });

  test("leaves the outcome and the cost in the log, without the words of the agent", async () => {
    const { round, logged } = setUp([stopOf("1")]);

    await round();

    expect(logged).toEqual([
      expect.stringMatching(
        /^Input brief finished: outcome=completed duration=\d+ms costUsd=0\.05$/,
      ),
    ]);
  });
});
