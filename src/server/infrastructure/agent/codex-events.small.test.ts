import { describe, expect, test } from "bun:test";

import {
  codexFailure,
  parseCodexLine,
} from "@/server/infrastructure/agent/codex-events";

const line = (value: unknown) => JSON.stringify(value);

describe("parseCodexLine", () => {
  test("reads the ID of the session", () => {
    expect(
      parseCodexLine(
        line({
          type: "thread.started",
          thread_id: "01a2d401-670f-7fb1-9e11-4d66137dbd17",
        }),
      ),
    ).toEqual({
      type: "thread.started",
      thread_id: "01a2d401-670f-7fb1-9e11-4d66137dbd17",
    });
  });

  test("reads the tokens of a finished turn", () => {
    expect(
      parseCodexLine(
        line({
          type: "turn.completed",
          usage: {
            input_tokens: 400,
            cached_input_tokens: 160,
            cache_write_input_tokens: 5,
            output_tokens: 40,
            reasoning_output_tokens: 8,
          },
        }),
      ),
    ).toEqual({
      type: "turn.completed",
      usage: {
        inputTokens: 400,
        cachedInputTokens: 160,
        cacheWriteInputTokens: 5,
        outputTokens: 40,
      },
    });
  });

  test("keeps the type of a line it does not know", () => {
    expect(parseCodexLine(line({ type: "turn.paused" }))).toEqual({
      type: "unknown",
      name: "turn.paused",
    });
  });

  test("keeps the type of an item it does not know", () => {
    expect(
      parseCodexLine(
        line({ type: "item.completed", item: { id: "i", type: "web_search" } }),
      ),
    ).toEqual({ type: "unknown", name: "web_search" });
  });

  test("does not take a session ID that could be read as an option", () => {
    expect(
      parseCodexLine(line({ type: "thread.started", thread_id: "--sandbox" })),
    ).toEqual({ type: "unknown", name: "thread.started" });
  });

  test("calls a broken line unknown", () => {
    expect(parseCodexLine("{")).toEqual({ type: "unknown", name: "broken" });
  });

  test("calls a line without a type unknown", () => {
    expect(parseCodexLine("[]")).toEqual({ type: "unknown", name: "broken" });
  });
});

describe("codexFailure", () => {
  // 上限に達したことは、セッションの記録の枠で見分ける。
  test("leaves the limit of the plan to the windows of the session", () => {
    expect(
      codexFailure("You’ve hit your usage limit. Try again at 11:52 AM."),
    ).toBe("error");
  });

  test("tells the limit that the factory gave", () => {
    expect(codexFailure("budget reached")).toBe("budget_exceeded");
  });

  test("calls everything else an error", () => {
    expect(codexFailure("unexpected status 401 Unauthorized")).toBe("error");
  });
});
