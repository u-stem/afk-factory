import { describe, expect, test } from "bun:test";

import {
  judgeResult,
  parseStreamLine,
} from "@/server/infrastructure/agent/stream-json";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

// 同じ行を、ファクトリーの読み手(`stream-json.ts`)と、作業ログの読み手(`work-log-lines.ts`)の両方に通す。
// 2つは、`system/init` と `result` の形を別々に持つ。ストリームの形が変わったとき、片方だけが読めなくなるのを見つける。

const INIT = JSON.stringify({
  type: "system",
  subtype: "init",
  session_id: "s1",
  tools: ["Bash"],
  mcp_servers: [],
  plugins: [],
  skills: [],
  agents: [],
  permissionMode: "dontAsk",
  written_at: "2026-12-05T08:25:24.287Z",
});

function result(extra: object) {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: "s1",
    total_cost_usd: 0.1,
    result: "Done.",
    written_at: "2026-12-05T08:25:25.000Z",
    ...extra,
  });
}

describe("a system/init line", () => {
  test("is read by the reader of the factory", () => {
    expect(parseStreamLine(INIT)?.type).toBe("system");
  });

  test("is read by the reader of the work log as a launch", () => {
    expect(parseWorkLogLine(INIT, 0)).toMatchObject([{ kind: "launch" }]);
  });

  // 作業ログは、画面に出すだけなので、判断に使う項目が欠けた行も読む。
  test("that lacks the fields the factory decides with is read only by the work log", () => {
    const minimal = '{"type":"system","subtype":"init"}';

    expect([
      parseStreamLine(minimal) === undefined,
      parseWorkLogLine(minimal, 0).length,
    ]).toEqual([true, 1]);
  });
});

describe("a result line", () => {
  test("is read by both readers", () => {
    const line = result({});

    expect([
      parseStreamLine(line)?.type,
      parseWorkLogLine(line, 0).map((entry) => entry.kind),
    ]).toEqual(["result", ["end"]]);
  });

  test.each([
    ["is_error", { is_error: true }],
    ["an error subtype", { subtype: "error_during_execution" }],
    ["the budget subtype", { subtype: "error_max_budget_usd" }],
  ])(
    "that ends in failure (%s) is a failure for both readers",
    (_case, extra) => {
      const line = result(extra);
      const event = parseStreamLine(line);

      expect([
        event?.type === "result" && judgeResult(event).kind !== "completed",
        parseWorkLogLine(line, 0).some(
          (entry) => entry.kind === "end" && !entry.ok,
        ),
      ]).toEqual([true, true]);
    },
  );

  test("that succeeds is a success for both readers", () => {
    const line = result({});
    const event = parseStreamLine(line);

    expect([
      event?.type === "result" && judgeResult(event).kind === "completed",
      parseWorkLogLine(line, 0).some(
        (entry) => entry.kind === "end" && entry.ok,
      ),
    ]).toEqual([true, true]);
  });
});
