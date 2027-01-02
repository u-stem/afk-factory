import { describe, expect, test } from "bun:test";

import type { RepoConfigProblem } from "@/server/application/ports/repo-config";
import { parseRepoConfig } from "@/server/infrastructure/repo-config";

describe("parseRepoConfig", () => {
  test("reads a complete config", () => {
    const text = JSON.stringify({
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
      protectedPaths: ["infra/**"],
      workflowChanges: "allow",
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "present",
      config: {
        setup: ["bun install --frozen-lockfile"],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: ".github/pull_request_template.md",
        protectedPaths: ["infra/**"],
        workflowChanges: "allow",
      },
    });
  });

  test("fills in the defaults for what the file leaves out", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "present",
      config: {
        setup: [],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: null,
        protectedPaths: [],
        workflowChanges: "hold",
      },
    });
  });

  test.each(["hold", "allow"] as const)(
    "reads workflowChanges %s as it is",
    (workflowChanges) => {
      const text = JSON.stringify({
        checks: [{ name: "test", run: "bun test" }],
        workflowChanges,
      });

      expect(parseRepoConfig(text)).toMatchObject({
        config: { workflowChanges },
      });
    },
  );

  test.each([
    ["an unknown word", "ask"],
    ["a boolean", true],
    ["null", null],
  ])("reports workflowChanges that is %s", (_case, workflowChanges) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      workflowChanges,
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: {
        items: [{ kind: "shape", path: "workflowChanges", problem: "invalid" }],
        omitted: 0,
      },
    });
  });

  test("reads the recording command", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      recording: { run: "bun run record" },
    });

    expect(parseRepoConfig(text)).toMatchObject({
      kind: "present",
      config: { recording: { run: "bun run record" } },
    });
  });

  test.each([[true], [false]])(
    "reads whether the recording command takes screenshots: %p",
    (screenshots) => {
      const text = JSON.stringify({
        checks: [{ name: "test", run: "bun test" }],
        recording: { run: "bun run record", screenshots },
      });

      expect(parseRepoConfig(text)).toMatchObject({
        kind: "present",
        config: { recording: { run: "bun run record", screenshots } },
      });
    },
  );

  test.each([[true], [false]])(
    "reads whether the recording is posted to the pull request: %p",
    (comment) => {
      const text = JSON.stringify({
        checks: [{ name: "test", run: "bun test" }],
        recording: { run: "bun run record", comment },
      });

      expect(parseRepoConfig(text)).toMatchObject({
        kind: "present",
        config: { recording: { run: "bun run record", comment } },
      });
    },
  );

  test("adds no recording key when the file leaves it out", () => {
    const read = parseRepoConfig(
      JSON.stringify({ checks: [{ name: "test", run: "bun test" }] }),
    );

    expect(read.kind === "present" && "recording" in read.config).toBe(false);
  });

  test.each<[string, unknown, string, RepoConfigProblem]>([
    ["null", null, "recording", "invalid"],
    ["a string", "bun run record", "recording", "invalid"],
    ["an array", ["bun run record"], "recording", "invalid"],
    ["an object without run", {}, "recording.run", "missing"],
    ["an object with an empty run", { run: "" }, "recording.run", "empty"],
    ["an object with a number as run", { run: 1 }, "recording.run", "invalid"],
    [
      "an object with a word as screenshots",
      { run: "bun run record", screenshots: "yes" },
      "recording.screenshots",
      "invalid",
    ],
    [
      "an object with a word as comment",
      { run: "bun run record", comment: "yes" },
      "recording.comment",
      "invalid",
    ],
    [
      "an object with screenshots only",
      { screenshots: true },
      "recording.run",
      "missing",
    ],
  ])("reports recording that is %s", (_case, recording, path, problem) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      recording,
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "shape", path, problem }], omitted: 0 },
    });
  });

  test("reads the scheduled checks", () => {
    const scheduledChecks = [
      { name: "audit", run: "bun audit", prompt: "Fix the dependencies" },
      { name: "contract", run: "bun run contract", prompt: "Fix the fake" },
    ];
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      scheduledChecks,
    });

    expect(parseRepoConfig(text)).toMatchObject({
      kind: "present",
      config: { scheduledChecks },
    });
  });

  test("adds no scheduledChecks key when the file leaves it out", () => {
    const read = parseRepoConfig(
      JSON.stringify({ checks: [{ name: "test", run: "bun test" }] }),
    );

    expect(read.kind === "present" && "scheduledChecks" in read.config).toBe(
      false,
    );
  });

  test("reads scheduled checks as long as the limits", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      scheduledChecks: [
        {
          name: "n".repeat(100),
          run: "r".repeat(2_000),
          prompt: "p".repeat(3_000),
        },
      ],
    });

    expect(parseRepoConfig(text).kind).toBe("present");
  });

  const AUDIT = { name: "audit", run: "bun audit", prompt: "Fix it" };

  test.each<[string, unknown, string, RepoConfigProblem]>([
    ["null", null, "scheduledChecks", "invalid"],
    ["an object", AUDIT, "scheduledChecks", "invalid"],
    [
      "without a prompt",
      [{ name: "audit", run: "bun audit" }],
      "scheduledChecks.0.prompt",
      "missing",
    ],
    [
      "with an empty run",
      [{ ...AUDIT, run: "" }],
      "scheduledChecks.0.run",
      "empty",
    ],
    [
      "with a name over the limit",
      [{ ...AUDIT, name: "n".repeat(101) }],
      "scheduledChecks.0.name",
      "invalid",
    ],
    [
      "with a run over the limit",
      [{ ...AUDIT, run: "r".repeat(2_001) }],
      "scheduledChecks.0.run",
      "invalid",
    ],
    [
      "with a prompt over the limit",
      [{ ...AUDIT, prompt: "p".repeat(3_001) }],
      "scheduledChecks.0.prompt",
      "invalid",
    ],
    [
      "with the same name twice",
      [AUDIT, { ...AUDIT, run: "true" }],
      "scheduledChecks.1.name",
      "invalid",
    ],
  ])("reports scheduledChecks %s", (_case, scheduledChecks, path, problem) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      scheduledChecks,
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "shape", path, problem }], omitted: 0 },
    });
  });

  test("reads the mutation command", () => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      mutation: { run: "bun run mutate" },
    });

    expect(parseRepoConfig(text)).toMatchObject({
      kind: "present",
      config: { mutation: { run: "bun run mutate" } },
    });
  });

  test("adds no mutation key when the file leaves it out", () => {
    const read = parseRepoConfig(
      JSON.stringify({ checks: [{ name: "test", run: "bun test" }] }),
    );

    expect(read.kind === "present" && "mutation" in read.config).toBe(false);
  });

  test.each<[string, unknown, string, RepoConfigProblem]>([
    ["null", null, "mutation", "invalid"],
    ["a string", "bun run mutate", "mutation", "invalid"],
    ["an array", ["bun run mutate"], "mutation", "invalid"],
    ["an object without run", {}, "mutation.run", "missing"],
    ["an object with an empty run", { run: "" }, "mutation.run", "empty"],
    ["an object with a null run", { run: null }, "mutation.run", "invalid"],
    ["an object with a number as run", { run: 1 }, "mutation.run", "invalid"],
  ])("reports mutation that is %s", (_case, mutation, path, problem) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      mutation,
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "shape", path, problem }], omitted: 0 },
    });
  });

  test("reads what the repository requires and its services", () => {
    const text = JSON.stringify({
      requires: ["docker"],
      services: ["docker compose up -d --wait"],
      checks: [{ name: "test", run: "bun test" }],
    });

    expect(parseRepoConfig(text)).toMatchObject({
      kind: "present",
      config: {
        requires: ["docker"],
        services: ["docker compose up -d --wait"],
      },
    });
  });

  test("adds no keys for Docker when the file leaves them out", () => {
    const read = parseRepoConfig(
      JSON.stringify({ checks: [{ name: "test", run: "bun test" }] }),
    );

    expect(
      read.kind === "present" &&
        ("requires" in read.config || "services" in read.config),
    ).toBe(false);
  });

  test.each<[string, object, string, RepoConfigProblem]>([
    [
      "an unknown requirement",
      { requires: ["podman"] },
      "requires.0",
      "invalid",
    ],
    [
      "a requirement that is no list",
      { requires: "docker" },
      "requires",
      "invalid",
    ],
    // サービスは、VM の中の Docker でだけ動かす。
    [
      "services without Docker",
      { services: ["compose up"] },
      "services",
      "invalid",
    ],
    [
      "an empty service command",
      { requires: ["docker"], services: [""] },
      "services.0",
      "empty",
    ],
  ])("reports %s", (_case, keys, path, problem) => {
    const text = JSON.stringify({
      checks: [{ name: "test", run: "bun test" }],
      ...keys,
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "shape", path, problem }], omitted: 0 },
    });
  });

  test("reads the kind of a check", () => {
    const text = JSON.stringify({
      checks: [{ name: "format", run: "bun fmt --check", kind: "format" }],
    });

    expect(parseRepoConfig(text)).toMatchObject({
      config: {
        checks: [{ name: "format", run: "bun fmt --check", kind: "format" }],
      },
    });
  });

  test.each([
    ["an unknown word", "lint"],
    ["a boolean", true],
    ["null", null],
  ])("reports the kind of a check that is %s", (_case, kind) => {
    const text = JSON.stringify({
      checks: [{ name: "format", run: "bun fmt --check", kind }],
    });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: {
        items: [{ kind: "shape", path: "checks.0.kind", problem: "invalid" }],
        omitted: 0,
      },
    });
  });

  test("tells that the file is missing", () => {
    expect(parseRepoConfig(undefined)).toEqual({ kind: "missing" });
  });

  test.each([
    ["truncated JSON", "{ checks: "],
    ["empty text", ""],
  ])("reports a JSON issue (%s)", (_case, text) => {
    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "json" }], omitted: 0 },
    });
  });

  test.each<[string, unknown, string, RepoConfigProblem]>([
    ["checks is empty", { checks: [] }, "checks", "empty"],
    ["checks is missing", { setup: ["true"] }, "checks", "missing"],
    ["checks is not an array", { checks: "x" }, "checks", "invalid"],
    [
      "a check has no run",
      { checks: [{ name: "test" }] },
      "checks.0.run",
      "missing",
    ],
    [
      "a check has no name",
      { checks: [{ run: "bun test" }] },
      "checks.0.name",
      "missing",
    ],
    [
      "a check has an empty run",
      { checks: [{ name: "test", run: "" }] },
      "checks.0.run",
      "empty",
    ],
    [
      "a check run is not a string",
      { checks: [{ name: "test", run: 1 }] },
      "checks.0.run",
      "invalid",
    ],
    [
      "a setup command is not a string",
      { setup: [1], checks: [{ name: "t", run: "true" }] },
      "setup.0",
      "invalid",
    ],
    [
      "a setup command is empty",
      { setup: [""], checks: [{ name: "t", run: "true" }] },
      "setup.0",
      "empty",
    ],
    [
      "a protected path is empty",
      { checks: [{ name: "t", run: "true" }], protectedPaths: [""] },
      "protectedPaths.0",
      "empty",
    ],
    [
      "a pull request template is empty",
      { checks: [{ name: "t", run: "true" }], prTemplate: "" },
      "prTemplate",
      "empty",
    ],
    ["not an object", [], "", "invalid"],
  ])("reports where the shape is wrong (%s)", (_case, value, path, problem) => {
    expect(parseRepoConfig(JSON.stringify(value))).toEqual({
      kind: "invalid",
      issues: { items: [{ kind: "shape", path, problem }], omitted: 0 },
    });
  });

  // 文面のまま渡す。`__proto__` は、オブジェクトのリテラルからは、自前のキーにならないため。
  test.each<[string, string, RepoConfigProblem]>([
    ["checks is null", '{"checks": null}', "invalid"],
    [
      "checks is only under a prototype key",
      '{"__proto__": {"checks": 1}}',
      "missing",
    ],
  ])(
    "tells a present value from a missing one (%s)",
    (_case, text, problem) => {
      expect(parseRepoConfig(text)).toEqual({
        kind: "invalid",
        issues: {
          items: [{ kind: "shape", path: "checks", problem }],
          omitted: 0,
        },
      });
    },
  );

  test("keeps the first 5 issues in the order they were found", () => {
    const text = JSON.stringify({
      setup: [1, 2, 3, 4, 5, 6, 7],
      checks: [{ name: "t", run: "true" }],
    });

    expect(parseRepoConfig(text)).toMatchObject({
      issues: {
        items: [
          { kind: "shape", path: "setup.0", problem: "invalid" },
          { kind: "shape", path: "setup.1", problem: "invalid" },
          { kind: "shape", path: "setup.2", problem: "invalid" },
          { kind: "shape", path: "setup.3", problem: "invalid" },
          { kind: "shape", path: "setup.4", problem: "invalid" },
        ],
      },
    });
  });

  test("counts the issues beyond the first 5", () => {
    const text = JSON.stringify({
      setup: [1, 2, 3, 4, 5, 6, 7],
      checks: [{ name: "t", run: "true" }],
    });

    expect(parseRepoConfig(text)).toMatchObject({ issues: { omitted: 2 } });
  });

  test("reports each wrong place of one config", () => {
    const text = JSON.stringify({ checks: [{ name: "", run: "" }] });

    expect(parseRepoConfig(text)).toEqual({
      kind: "invalid",
      issues: {
        items: [
          { kind: "shape", path: "checks.0.name", problem: "empty" },
          { kind: "shape", path: "checks.0.run", problem: "empty" },
        ],
        omitted: 0,
      },
    });
  });

  test("never carries the values the repository wrote", () => {
    const text = JSON.stringify({ checks: [{ name: "secret-name", run: 1 }] });

    expect(JSON.stringify(parseRepoConfig(text))).not.toContain("secret-name");
  });
});
