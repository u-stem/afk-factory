import { describe, expect, test } from "bun:test";

import {
  judgeResult,
  parseStreamLine,
  parseToolActivity,
} from "@/server/infrastructure/agent/stream-json";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

// 同じ行を、ファクトリーの読み手(`stream-json.ts`)と、作業ログの読み手(`work-log-lines.ts`)の両方に通す。
// 2つは、`system/init` と `result` の形を別々に持つ。ストリームの形が変わったとき、片方だけが読めなくなるのを見つける。

const INIT = JSON.stringify({
  type: "system",
  subtype: "init",
  session_id: "s1",
  claude_code_version: "2.1.348",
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

// 読み手ごとの、行の読み方。どちらの読み手で落ちたかが、テストの名前に出るようにする。
const FACTORY_KIND = (line: string) => parseStreamLine(line)?.type;
const WORK_LOG_KINDS = (line: string) =>
  parseWorkLogLine(line, 0).map((entry) => entry.kind);

function judgedAs(line: string): string | undefined {
  const event = parseStreamLine(line);
  return event?.type === "result" ? judgeResult(event).kind : undefined;
}

function endedOk(line: string): boolean | undefined {
  const end = parseWorkLogLine(line, 0).find((entry) => entry.kind === "end");
  return end?.kind === "end" ? end.ok : undefined;
}

describe("a system/init line", () => {
  test("is read by the reader of the factory", () => {
    expect(FACTORY_KIND(INIT)).toBe("system");
  });

  test("is read by the reader of the work log as a launch", () => {
    expect(WORK_LOG_KINDS(INIT)).toEqual(["launch"]);
  });

  // 作業ログは、画面に出すだけなので、判断に使う項目が欠けた行も読む。
  describe("that lacks the fields the factory decides with", () => {
    const MINIMAL = '{"type":"system","subtype":"init"}';

    test("is not read by the reader of the factory", () => {
      expect(FACTORY_KIND(MINIMAL)).toBeUndefined();
    });

    test("is still read by the reader of the work log", () => {
      expect(WORK_LOG_KINDS(MINIMAL)).toEqual(["launch"]);
    });
  });
});

// 版は、記録(`stream-json.ts`)と作業ログ(`work-log-lines.ts`)が、同じ決まりで読む。画面の版と、記録の版が食い違わないため。
describe("the version of claude in a system/init line", () => {
  function init(claude_code_version: unknown): string {
    return JSON.stringify({
      ...JSON.parse(INIT),
      claude_code_version,
    });
  }

  function factoryVersion(line: string): string | null | undefined {
    const event = parseStreamLine(line);
    return event?.type === "system" ? event.claude_code_version : undefined;
  }

  function workLogVersion(line: string): string | null | undefined {
    const launch = parseWorkLogLine(line, 0).find(
      (entry) => entry.kind === "launch",
    );
    return launch?.kind === "launch" ? launch.claudeCodeVersion : undefined;
  }

  test.each<[string, unknown]>([
    ["a plain version", "2.1.348"],
    ["a version with a suffix", "2.1.348-beta.1+build"],
    ["the longest version", "1".repeat(40)],
    ["a version that is too long", "1".repeat(41)],
    ["a version with a space", "2.1.348 beta"],
    ["a version with a control character", "2.1.348\u001b[31m"],
    ["an empty string", ""],
    ["a number", 2],
    ["null", null],
    ["no version", undefined],
  ])("reads %s the same in both readers", (_case, value) => {
    const line = init(value);
    expect(workLogVersion(line)).toBe(factoryVersion(line));
  });
});

describe("a result line", () => {
  test("is read by the reader of the factory", () => {
    expect(FACTORY_KIND(result({}))).toBe("result");
  });

  test("is read by the reader of the work log as an end", () => {
    expect(WORK_LOG_KINDS(result({}))).toEqual(["end"]);
  });

  test("that succeeds is a completion for the factory", () => {
    expect(judgedAs(result({}))).toBe("completed");
  });

  test("that succeeds is an end that is ok for the work log", () => {
    expect(endedOk(result({}))).toBe(true);
  });

  describe.each([
    ["is_error", { is_error: true }],
    ["an error subtype", { subtype: "error_during_execution" }],
    ["the budget subtype", { subtype: "error_max_budget_usd" }],
  ])("that ends in failure (%s)", (_case, extra) => {
    test("is not a completion for the factory", () => {
      expect(judgedAs(result(extra))).not.toBe("completed");
    });

    test("is an end that is not ok for the work log", () => {
      expect(endedOk(result(extra))).toBe(false);
    });
  });
});

// 起動の印は、ファクトリーが書く行で、claude の行ではない。作業ログだけが読み、ストリームを読む側は、行として数えない。
describe("a launch marker line", () => {
  const MARKER = JSON.stringify({
    type: "afk_factory_launch",
    phase: "implementing",
    at: "2026-12-05T08:25:23.000Z",
  });

  test("is not read by the reader of the factory", () => {
    expect(FACTORY_KIND(MARKER)).toBeUndefined();
  });

  // 読む起動の確かめは、知らない種類の行を「確かめられなかった」と数える。
  // 印をその読み手に渡すと、どの読む起動も確かめられなくなるので、起動(`claude-runner.ts`)は、印を渡さずに書く。
  test("would be counted as an unknown line by the read audit, so the runner never feeds it", () => {
    expect(parseToolActivity(MARKER)).toMatchObject({
      unreadable: true,
      unknownTypes: ["afk_factory_launch"],
    });
  });

  test("is read by the reader of the work log as a launch", () => {
    expect(WORK_LOG_KINDS(MARKER)).toEqual(["launch"]);
  });
});
