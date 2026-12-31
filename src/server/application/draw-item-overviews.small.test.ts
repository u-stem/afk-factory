import { describe, expect, test } from "bun:test";

import { createDrawItemOverviews } from "@/server/application/draw-item-overviews";
import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import type { DescribedItem } from "@/server/application/ports/item-overview-repository";
import type { ToollessJudgementDeps } from "@/server/application/toolless-judgement";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import { ITEM_OVERVIEW_MIN_LENGTH } from "@/server/domain/item-overview";
import type { Overview } from "@/server/domain/overview";

const LONG = "a".repeat(ITEM_OVERVIEW_MIN_LENGTH);

const OVERVIEW: Overview = {
  before: "It stops.",
  after: "It retries.",
  blocks: [
    {
      kind: "tags",
      title: "Not covered",
      items: [{ text: "Login", tone: "plain" }],
    },
  ],
};

const itemOf = (id: string, changed: Partial<DescribedItem> = {}) =>
  ({
    id,
    kind: "feature",
    source: "ui",
    title: `The title of ${id}`,
    description: `${LONG} of ${id}`,
    ...changed,
  }) satisfies DescribedItem;

function setUp(
  items: readonly DescribedItem[],
  options: {
    readonly deps?: Partial<ToollessJudgementDeps>;
    /** 答えの形が合わないか。 */
    readonly unreadable?: boolean;
    /** 図解を書く所が、例外を投げるか。 */
    readonly writeFails?: boolean;
    /** エージェントが動いている間に、止める合図を出すか。 */
    readonly abortWhileRunning?: boolean;
    /** エージェントが動いている間に、ほかのタスクが終わるか。 */
    readonly restFinishesWhileRunning?: boolean;
  } = {},
) {
  const state = { items };
  const requests: AgentRequest[] = [];
  const recorded: (readonly [string, Overview])[] = [];
  const logged: string[] = [];
  const abort = new AbortController();
  const outcome: AgentOutcome = {
    kind: "completed",
    sessionId: "session",
    totalCostUsd: 0.1,
    resultText: "The words of the agent",
    structuredOutput: OVERVIEW,
    durationMs: 10,
    rateLimit: null,
  };
  const draw = createDrawItemOverviews({
    ...createToollessDepsForTest({
      agent: {
        async run(request) {
          requests.push(request);
          if (options.abortWhileRunning === true) abort.abort();
          if (options.restFinishesWhileRunning === true) state.items = [];
          return outcome;
        },
      },
      ...options.deps,
    }),
    itemOverviews: {
      listUndrawn: () => state.items,
      record: ({ id }, overview) => {
        if (options.writeFails === true) throw new Error("The disk is full");
        recorded.push([id, overview]);
      },
    },
    itemOverviewFormat: {
      jsonSchema: '{"title":"overview"}',
      parse: () => (options.unreadable === true ? undefined : OVERVIEW),
    },
    ids: { generate: () => "n1" },
    log: (message) => logged.push(message),
  });
  return { round: () => draw(abort.signal), state, requests, recorded, logged };
}

describe("createDrawItemOverviews", () => {
  test("draws an overview for every item with a long description", async () => {
    const { round, recorded } = setUp([itemOf("1"), itemOf("2")]);

    await round();

    expect(recorded).toEqual([
      ["1", OVERVIEW],
      ["2", OVERVIEW],
    ]);
  });

  test("asks nothing for a description that is short enough to read", async () => {
    const { round, requests } = setUp([itemOf("1", { description: "Short" })]);

    await round();

    expect(requests).toEqual([]);
  });

  test("shows the agent the title and the description", async () => {
    const { round, requests } = setUp([itemOf("1")]);

    await round();

    expect(requests[0]?.prompt).toContain(
      `The title of 1\n</work-item-n1>\n\n<work-item-description-n1>\n${LONG} of 1`,
    );
  });

  test("gives the agent no tools", async () => {
    const { round, requests } = setUp([itemOf("1")]);

    await round();

    expect(requests[0]?.expected.tools).toEqual([]);
  });

  test("asks only once about a description whose overview could not be read", async () => {
    const { round, requests } = setUp([itemOf("1")], { unreadable: true });

    await round();
    await round();

    expect(requests).toHaveLength(1);
  });

  test.each<[string, Partial<DescribedItem>]>([
    ["description", { description: `${LONG} rewritten` }],
    ["title", { title: "Another title" }],
  ])("asks again after the %s was changed", async (_name, changed) => {
    const { round, state, requests } = setUp([itemOf("1")], {
      unreadable: true,
    });

    await round();
    state.items = [itemOf("1", changed)];
    await round();

    expect(requests).toHaveLength(2);
  });

  test("asks nothing for an item that was finished while another was drawn", async () => {
    const { round, requests } = setUp([itemOf("1"), itemOf("2")], {
      restFinishesWhileRunning: true,
    });

    await round();

    expect(requests).toHaveLength(1);
  });

  test("writes nothing for an answer that could not be read", async () => {
    const { round, recorded } = setUp([itemOf("1")], { unreadable: true });

    await round();

    expect(recorded).toEqual([]);
  });

  test("asks only once even when the overview could not be written", async () => {
    const { round, requests } = setUp([itemOf("1")], { writeFails: true });

    await round().catch(() => undefined);
    await round();

    expect(requests).toHaveLength(1);
  });

  test("asks again in a later round when the factory was held", async () => {
    const holds = [true, false, false, false];
    const { round, recorded } = setUp([itemOf("1")], {
      deps: { hold: { active: () => holds.shift() ?? false } },
    });

    await round();
    await round();

    expect(recorded).toEqual([["1", OVERVIEW]]);
  });

  test("goes to no further item when no agent can start", async () => {
    let asked = 0;
    const { round } = setUp([itemOf("1"), itemOf("2")], {
      deps: {
        hold: {
          active: () => {
            asked += 1;
            return true;
          },
        },
      },
    });

    await round();

    expect(asked).toBe(1);
  });

  test("goes to no further item after it was told to stop", async () => {
    const { round, requests } = setUp([itemOf("1"), itemOf("2")], {
      abortWhileRunning: true,
    });

    await round();

    expect(requests).toHaveLength(1);
  });

  test("writes one line about each call without the words of the item", async () => {
    const { round, logged } = setUp([itemOf("1")]);

    await round();

    expect(logged).toEqual([
      expect.stringMatching(
        /^Work item overview finished: outcome=completed duration=\d+ms costUsd=0\.1$/,
      ),
    ]);
  });
});
