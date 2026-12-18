import { describe, expect, test } from "bun:test";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import { askInForm } from "@/server/application/run-work-item-answer";
import type { AgentSession } from "@/server/application/run-work-item-context";
import type { AnswerForm } from "@/server/application/run-work-item-prompts";
import type { RunLaunchPurpose } from "@/server/domain/launch-purpose";
import type { LaunchLabel } from "@/server/domain/work-log";

function completed(
  resultText: string,
  structuredOutput: unknown,
): Extract<AgentOutcome, { kind: "completed" }> {
  return {
    kind: "completed",
    sessionId: "session-1",
    totalCostUsd: 1,
    resultText,
    structuredOutput,
    durationMs: 1,
    rateLimit: null,
  };
}

const JSON_ANSWER = ["Here it is.", "```json", '{"value":1}', "```"].join("\n");

type Launch = {
  readonly via: "answer" | "answerKeepingCache";
  readonly prompt: string;
  readonly purpose: RunLaunchPurpose;
  readonly label: LaunchLabel | undefined;
  readonly jsonSchema?: string;
};

function setUp(keeps: boolean) {
  const launches: Launch[] = [];
  const forms: AnswerForm[] = [];
  const session: AgentSession = {
    work: async (): Promise<never> => {
      throw new Error("the answer does not work");
    },
    read: async (): Promise<never> => {
      throw new Error("the answer does not read");
    },
    answer: async (prompt, jsonSchema, purpose, label) => {
      launches.push({ via: "answer", prompt, jsonSchema, purpose, label });
      return completed("Done.", { value: 2 });
    },
    answerKeepingCache: async (prompt, purpose, label) => {
      launches.push({ via: "answerKeepingCache", prompt, purpose, label });
      return completed(JSON_ANSWER, undefined);
    },
    keepsCache: () => keeps,
  };
  const ask = () =>
    askInForm(session, {
      prompt: async (form) => {
        forms.push(form);
        return `prompt for ${form}`;
      },
      jsonSchema: "SCHEMA",
      purpose: "build",
      label: "replying",
    });
  return { ask, launches, forms };
}

describe("askInForm", () => {
  test("keeps the cache when the session can read it", async () => {
    const world = setUp(true);

    await world.ask();

    expect(world.launches.map((launch) => launch.via)).toEqual([
      "answerKeepingCache",
    ]);
  });

  test("asks for the text form when it keeps the cache", async () => {
    const world = setUp(true);

    await world.ask();

    expect(world.forms).toEqual(["text"]);
  });

  test("passes the purpose and the label to the launch that keeps the cache", async () => {
    const world = setUp(true);

    await world.ask();

    expect(world.launches[0]).toMatchObject({
      purpose: "build",
      label: "replying",
    });
  });

  test("reads the value out of the json block of the text", async () => {
    const world = setUp(true);

    const answered = await world.ask();

    expect(answered.value).toEqual({ value: 1 });
  });

  test("tells the form of a text answer", async () => {
    const world = setUp(true);

    const answered = await world.ask();

    expect(answered.form).toBe("text");
  });

  test("returns the text of a text answer as it is", async () => {
    const world = setUp(true);

    const answered = await world.ask();

    expect(answered.resultText).toBe(JSON_ANSWER);
  });

  test("falls back to the launch without tools when the cache is not readable", async () => {
    const world = setUp(false);

    await world.ask();

    expect(world.launches.map((launch) => launch.via)).toEqual(["answer"]);
  });

  test("passes the schema, the purpose and the label to the launch without tools", async () => {
    const world = setUp(false);

    await world.ask();

    expect(world.launches[0]).toMatchObject({
      jsonSchema: "SCHEMA",
      purpose: "build",
      label: "replying",
    });
  });

  test("asks for the structured form when the cache is not readable", async () => {
    const world = setUp(false);

    await world.ask();

    expect(world.forms).toEqual(["structured"]);
  });

  test("takes the value of a structured answer from its structured output", async () => {
    const world = setUp(false);

    const answered = await world.ask();

    expect(answered.value).toEqual({ value: 2 });
  });

  test("tells the form of a structured answer", async () => {
    const world = setUp(false);

    const answered = await world.ask();

    expect(answered.form).toBe("structured");
  });
});
