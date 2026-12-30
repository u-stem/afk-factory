import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CONTAINER_LIMIT,
  createSbxUsageReader,
  parseSandboxUsage,
} from "@/server/infrastructure/sandbox/sbx-usage";

const MEMORY = ["MemTotal:  2054208 kB", "MemAvailable:   1874960 kB"];

// Docker の API が答えた1件から、使わない欄を1つだけ残したもの。
const container = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  Id: "f977",
  Names: ["/cache"],
  Image: "redis:7-alpine",
  Labels: {},
  State: "running",
  Status: "Up 2 seconds",
  Health: { Status: "none", FailingStreak: 0 },
  ...overrides,
});
const stats = (id: string, usage: number, inactiveFile?: number) => ({
  id,
  memory_stats: { usage, stats: { inactive_file: inactiveFile } },
});
const outputOf = (...answers: readonly unknown[]) =>
  [...MEMORY, ...answers.map((answer) => JSON.stringify(answer)), ""].join(
    "\n",
  );

describe("parseSandboxUsage", () => {
  test("reads the memory of the sandbox", () => {
    expect(parseSandboxUsage(outputOf([])).memory).toEqual({
      used: (2054208 - 1874960) * 1024,
      total: 2054208 * 1024,
    });
  });

  test("reads a container with the memory that cannot be given back", () => {
    const text = outputOf([container()], stats("f977", 6_701_056, 1_000_000));

    expect(parseSandboxUsage(text).containers).toEqual([
      { name: "cache", state: "running", memoryBytes: 5_701_056 },
    ]);
  });

  test("reads the memory of a container without details", () => {
    const text = outputOf([container()], stats("f977", 100));

    expect(parseSandboxUsage(text).containers?.[0]?.memoryBytes).toBe(100);
  });

  test("names a container of compose by its service, in the order of the names", () => {
    const db = container({
      Id: "aa",
      Names: ["/work-db-1"],
      Labels: { "com.docker.compose.service": "db" },
    });
    const text = outputOf([container(), db]);

    expect(parseSandboxUsage(text).containers?.map(({ name }) => name)).toEqual(
      ["cache", "db"].toSorted(),
    );
  });

  test.each([
    ["Exited (0) 2 seconds ago", "finished"],
    ["Exited (1) 2 seconds ago", "failed"],
  ] as const)("tells how a container ended: %s", (Status, state) => {
    const text = outputOf([container({ State: "exited", Status })]);

    expect(parseSandboxUsage(text).containers).toEqual([
      { name: "cache", state, memoryBytes: null },
    ]);
  });

  test("reads a container without a health check and without labels", () => {
    const text = outputOf([container({ Health: null, Labels: null })]);

    expect(parseSandboxUsage(text).containers?.[0]?.state).toBe("running");
  });

  // 名前は、リポジトリが決めた文であるため。
  test("keeps a name on one line and within the limit", () => {
    const name = `a\u0007b\nc${"x".repeat(200)}`;
    const text = outputOf([container({ Names: [name] })]);

    expect(parseSandboxUsage(text).containers?.[0]?.name).toBe(
      `ab c${"x".repeat(76)}`,
    );
  });

  test("names a container without a name by its id", () => {
    const text = outputOf([container({ Names: [] })]);

    expect(parseSandboxUsage(text).containers?.[0]?.name).toBe("f977");
  });

  test("counts the containers over the limit", () => {
    const many = Array.from({ length: CONTAINER_LIMIT + 2 }, () => container());
    const usage = parseSandboxUsage(outputOf(many));

    expect([usage.containers?.length, usage.omittedContainers]).toEqual([
      CONTAINER_LIMIT,
      2,
    ]);
  });

  test("tells what it could not read", () => {
    expect(parseSandboxUsage("sh: docker: not found")).toEqual({
      memory: null,
      containers: null,
      omittedContainers: 0,
    });
  });
});

describe("createSbxUsageReader", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "sbx-usage-"));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  const readerWith = (body: string) => {
    const command = join(folder, "sbx");
    writeFileSync(command, `#!/bin/sh\n${body}\n`);
    chmodSync(command, 0o755);
    return createSbxUsageReader({ command, env: { PATH: "/usr/bin:/bin" } });
  };

  test("runs one command in the sandbox", async () => {
    const reader = readerWith('echo "MemTotal: 2 kB"; echo "MemAvailable: $#"');

    expect((await reader.read("afk-1"))?.memory).toEqual({
      used: 2048 - 7 * 1024,
      total: 2048,
    });
  });

  test("tells nothing when the command fails", async () => {
    expect(await readerWith("exit 1").read("afk-1")).toBeUndefined();
  });
});
