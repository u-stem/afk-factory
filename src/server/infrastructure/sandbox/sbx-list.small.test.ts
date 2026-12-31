import { describe, expect, test } from "bun:test";

import {
  parseSandboxList,
  parseSecretList,
  parseTemplateList,
} from "@/server/infrastructure/sandbox/sbx-list";

// sbx 0.57.0 が答えた1件から、使わない欄を1つだけ残したもの。
const RUNNING = {
  name: "afk-1",
  agent: "claude",
  status: "running",
  cpus: 6,
  memory_mib: 8192,
  created_at: "2026-12-30T01:05:41Z",
  mounts: ["/runs/1/worktree:/runs/1/worktree", "/runs/1:/runs/1:ro"],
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
        writable: ["/runs/1/worktree"],
      },
    ]);
  });

  test("reads any other status as not running", () => {
    const stopped = { ...RUNNING, status: "stopped" };

    expect(parseSandboxList(JSON.stringify([stopped]))?.[0]?.running).toBe(
      false,
    );
  });

  // `sbx create` に場所を渡さずに作った VM には、`mounts` の欄がない。
  test("reads a sandbox that shows no folder", () => {
    const { mounts: _mounts, ...bare } = RUNNING;

    expect(parseSandboxList(JSON.stringify([bare]))?.[0]?.writable).toEqual([]);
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

describe("parseTemplateList", () => {
  const TEMPLATE = {
    id: "sha256:6ec4",
    repository: "docker.io/library/afk-factory",
    tag: "0123456789abcdef",
  };

  test("reads what tells the templates apart", () => {
    const list = JSON.stringify([{ ...TEMPLATE, flavor: "claude", size: 1 }]);

    expect(parseTemplateList(list)).toEqual([TEMPLATE]);
  });

  test("refuses the whole list when one entry has another shape", () => {
    const list = JSON.stringify([TEMPLATE, { id: "sha256:8523" }]);

    expect(parseTemplateList(list)).toBeUndefined();
  });

  test("refuses what is not JSON", () => {
    expect(parseTemplateList("No templates found")).toBeUndefined();
  });
});

describe("parseSecretList", () => {
  const entry = (name: string, scope = "global") => ({
    scope,
    type: "service",
    name,
    secret: "****",
  });
  const listOf = (secrets: readonly unknown[]) => JSON.stringify({ secrets });

  test("reads the names of the logins", () => {
    expect(parseSecretList(listOf([entry("anthropic")]))).toEqual([
      "anthropic",
    ]);
  });

  test("leaves out a login that only one sandbox can use", () => {
    expect(parseSecretList(listOf([entry("anthropic", "afk-1")]))).toEqual([]);
  });

  test("refuses the whole list when one entry has another shape", () => {
    expect(
      parseSecretList(listOf([entry("anthropic"), { type: "service" }])),
    ).toBeUndefined();
  });

  test("refuses what is not JSON", () => {
    expect(parseSecretList("No secrets found")).toBeUndefined();
  });
});
