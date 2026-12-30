import { describe, expect, test } from "bun:test";

import { parseSandboxList } from "@/server/infrastructure/sandbox/sbx-list";

// sbx 0.57.0 が答えた1件から、使わない欄を1つだけ残したもの。
const RUNNING = {
  name: "afk-1",
  agent: "claude",
  status: "running",
  cpus: 6,
  memory_mib: 8192,
  created_at: "2026-12-30T01:05:41Z",
};

describe("parseSandboxList", () => {
  test("reads a running sandbox", () => {
    expect(parseSandboxList(JSON.stringify([RUNNING]))).toEqual([
      {
        name: "afk-1",
        running: true,
        cpus: 6,
        memoryMib: 8192,
        createdAt: new Date("2026-12-30T01:05:41Z"),
      },
    ]);
  });

  test("reads any other status as not running", () => {
    const stopped = { ...RUNNING, status: "stopped" };

    expect(parseSandboxList(JSON.stringify([stopped]))?.[0]?.running).toBe(
      false,
    );
  });

  test("reads an empty list", () => {
    expect(parseSandboxList("[]")).toEqual([]);
  });

  // 一部だけを読むと、残っている VM を、ないものと取り違えるため。
  test("refuses the whole list when one entry has another shape", () => {
    const list = JSON.stringify([RUNNING, { name: "afk-2" }]);

    expect(parseSandboxList(list)).toBeUndefined();
  });

  test("refuses what is not JSON", () => {
    expect(parseSandboxList("No sandboxes found")).toBeUndefined();
  });
});
