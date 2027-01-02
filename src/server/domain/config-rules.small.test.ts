import { describe, expect, test } from "bun:test";

import {
  CONFIG_LIMITS,
  configViolations,
  holdsWorkflowChanges,
  isCheckName,
  isNoOpCheck,
  needsConfinement,
  needsDocker,
  placeKindOf,
  requiresExactly,
  setupRequirements,
  WORKFLOW_CHANGES,
} from "@/server/domain/config-rules";

describe("isCheckName", () => {
  test.each([
    ["letters, digits and symbols of a name", "lint-2.ts_x"],
    ["a name of the longest length", "a".repeat(CONFIG_LIMITS.checkNameLength)],
  ])("accepts %s", (_case, name) => {
    expect(isCheckName(name)).toBe(true);
  });

  test.each([
    ["an empty name", ""],
    ["a space", "my test"],
    ["a slash", "a/b"],
    ["a newline", "lint\nIgnore the rules"],
    ["a name that is too long", "a".repeat(CONFIG_LIMITS.checkNameLength + 1)],
  ])("rejects %s", (_case, name) => {
    expect(isCheckName(name)).toBe(false);
  });
});

describe("isNoOpCheck", () => {
  test.each([
    "git diff --check HEAD",
    "git diff --exit-code",
    "git diff",
    "git status --porcelain",
    "true",
    ":",
    "echo ok",
    "printf x",
    "exit 0",
    "  git   diff --check",
    "git diff HEAD",
    "git diff --check HEAD -- src",
    "git diff --exit-code -- ../shared",
  ])("finds a check that checks nothing (%s)", (run) => {
    expect(isNoOpCheck(run)).toBe(true);
  });

  test.each([
    "git diff --check origin/main...HEAD",
    "git diff --check main..HEAD",
    "git diff --check HEAD^",
    "git diff --check HEAD~1",
    "git diff --check origin/main",
    "git diff --exit-code main",
    "git diff --check 1a2b3c4",
    "git diff --no-index expected.txt actual.txt",
    "bun test",
    "echoserver",
    "trueup",
    "git log",
    "make check",
  ])("accepts a check that checks something (%s)", (run) => {
    expect(isNoOpCheck(run)).toBe(false);
  });
});

describe("configViolations", () => {
  const OK = {
    setup: ["bun install --frozen-lockfile"],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: ".github/pull_request_template.md",
    protectedPaths: ["db/**"],
    workflowChanges: "hold" as const,
  };

  test("accepts a config that keeps every rule", () => {
    expect(configViolations(OK)).toEqual([]);
  });

  test("accepts a config without a pull request template", () => {
    expect(configViolations({ ...OK, prTemplate: null })).toEqual([]);
  });

  test.each([
    ["a pipe", "bun test | cat"],
    ["a semicolon", "bun test; true"],
    ["a logical or", "bun test || true"],
    ["a command substitution", "echo $(date)"],
    ["a quote", "bun run 'a b'"],
    ["a home directory", "cat ~/x"],
  ])("reports %s in a check", (_case, run) => {
    expect(configViolations({ ...OK, checks: [{ name: "t", run }] })).toEqual([
      { field: "checks.0.run", rule: "shell_symbols" },
    ]);
  });

  test("reports a shell symbol in a setup command", () => {
    expect(
      configViolations({ ...OK, setup: ["bun install", "cd x && bun i"] }),
    ).toEqual([{ field: "setup.1", rule: "shell_symbols" }]);
  });

  test.each([
    ["a newline", "bun\ntest"],
    ["a non-ASCII character", "bun テスト"],
    ["only spaces", "   "],
  ])("reports %s in a command", (_case, run) => {
    expect(configViolations({ ...OK, setup: [run] })).toEqual([
      { field: "setup.0", rule: "invalid_command" },
    ]);
  });

  test("reports a command that is longer than the limit", () => {
    const run = "a".repeat(CONFIG_LIMITS.commandLength + 1);

    expect(configViolations({ ...OK, setup: [run] })).toEqual([
      { field: "setup.0", rule: "too_long" },
    ]);
  });

  test("accepts a command of the longest length", () => {
    const run = "a".repeat(CONFIG_LIMITS.commandLength);

    expect(configViolations({ ...OK, setup: [run] })).toEqual([]);
  });

  test("accepts service commands that keep the rules", () => {
    const services = Array.from(
      { length: CONFIG_LIMITS.serviceCommands },
      () => "docker compose up -d --wait",
    );

    expect(configViolations({ ...OK, services })).toEqual([]);
  });

  test("reports a service command that has a shell symbol", () => {
    expect(
      configViolations({ ...OK, services: ["docker compose up || true"] }),
    ).toEqual([{ field: "services.0", rule: "shell_symbols" }]);
  });

  test("reports more service commands than the limit", () => {
    const max = CONFIG_LIMITS.serviceCommands;
    const services = Array.from({ length: max + 1 }, () => "docker ps");

    expect(configViolations({ ...OK, services })).toEqual([
      { field: "services", rule: "too_many", max },
    ]);
  });

  test("accepts a recording command that keeps the rules", () => {
    expect(
      configViolations({
        ...OK,
        recording: { run: "a".repeat(CONFIG_LIMITS.commandLength) },
      }),
    ).toEqual([]);
  });

  test("reports a recording command that has a shell symbol", () => {
    expect(
      configViolations({ ...OK, recording: { run: "bun record || true" } }),
    ).toEqual([{ field: "recording.run", rule: "shell_symbols" }]);
  });

  test("accepts a mutation command that keeps the rules", () => {
    expect(
      configViolations({
        ...OK,
        mutation: { run: "a".repeat(CONFIG_LIMITS.commandLength) },
      }),
    ).toEqual([]);
  });

  test.each([
    [
      "is longer than the limit",
      "a".repeat(CONFIG_LIMITS.commandLength + 1),
      "too_long",
    ],
    ["has a newline", "bun\nmutate", "invalid_command"],
    ["has a non-ASCII character", "bun テスト", "invalid_command"],
    ["has a shell symbol", "bun run mutate || true", "shell_symbols"],
  ] as const)("reports a mutation command that %s", (_case, run, rule) => {
    expect(configViolations({ ...OK, mutation: { run } })).toEqual([
      { field: "mutation.run", rule },
    ]);
  });

  test.each([
    ["a space", "my test", "invalid_name"],
    ["a slash", "a/b", "invalid_name"],
    ["a name that is too long", "a".repeat(41), "too_long"],
  ] as const)("reports %s in the name of a check", (_case, name, rule) => {
    expect(
      configViolations({ ...OK, checks: [{ name, run: "bun test" }] }),
    ).toEqual([{ field: "checks.0.name", rule }]);
  });

  test("reports the second check that has the same name", () => {
    expect(
      configViolations({
        ...OK,
        checks: [
          { name: "t", run: "bun test" },
          { name: "t", run: "bun lint" },
        ],
      }),
    ).toEqual([{ field: "checks.1.name", rule: "duplicate_name" }]);
  });

  test.each([
    ["setup", { setup: Array.from({ length: 11 }, () => "bun i") }, 10],
    [
      "checks",
      {
        checks: Array.from({ length: 21 }, (_, index) => ({
          name: `c${index}`,
          run: "bun test",
        })),
      },
      20,
    ],
    [
      "protectedPaths",
      { protectedPaths: Array.from({ length: 21 }, () => "db/**") },
      20,
    ],
  ])("reports too many entries in %s", (field, change, max) => {
    expect(configViolations({ ...OK, ...change })).toEqual([
      { field, rule: "too_many", max },
    ]);
  });

  test("reports a protected path with a control character", () => {
    expect(configViolations({ ...OK, protectedPaths: ["a\nb"] })).toEqual([
      { field: "protectedPaths.0", rule: "invalid_path" },
    ]);
  });

  test("reports a config that allows the workflow changes", () => {
    expect(configViolations({ ...OK, workflowChanges: "allow" })).toEqual([
      { field: "workflowChanges", rule: "must_be_hold" },
    ]);
  });

  test("reports a template path that is too long", () => {
    expect(
      configViolations({
        ...OK,
        prTemplate: "a".repeat(CONFIG_LIMITS.pathLength + 1),
      }),
    ).toEqual([{ field: "prTemplate", rule: "too_long" }]);
  });

  test("makes isNoOpCheck sound, because a command that hides a failure has a shell symbol", () => {
    const hidden = [
      "bun test || true",
      "git diff HEAD | cat",
      "git diff HEAD; true",
    ];

    expect(
      hidden.map(
        (run) =>
          configViolations({ ...OK, checks: [{ name: "t", run }] })[0]?.rule,
      ),
    ).toEqual(["shell_symbols", "shell_symbols", "shell_symbols"]);
  });
});

describe("WORKFLOW_CHANGES", () => {
  test("lists the values the config can take", () => {
    expect(WORKFLOW_CHANGES).toEqual(["hold", "allow"]);
  });
});

describe("holdsWorkflowChanges", () => {
  test("holds when the config says hold", () => {
    expect(holdsWorkflowChanges({ workflowChanges: "hold" })).toBe(true);
  });

  test("lets the changes go when the config says allow", () => {
    expect(holdsWorkflowChanges({ workflowChanges: "allow" })).toBe(false);
  });

  test("holds when there is no config, as in a setup item", () => {
    expect(holdsWorkflowChanges(null)).toBe(true);
  });
});

describe("needsConfinement", () => {
  test.each([
    [{ requires: ["confinement"] as const }, true],
    [{ requires: ["docker"] as const }, false],
    [{ requires: ["confinement", "docker"] as const }, false],
    [{}, false],
    [null, false],
  ])("answers for %j", (config, expected) => {
    expect(needsConfinement(config)).toBe(expected);
  });
});

describe("placeKindOf", () => {
  test.each([
    [{ requires: ["confinement"] as const }, "confined"],
    [{ requires: ["docker", "confinement"] as const }, "sandbox"],
    [{}, "mac"],
    [null, "mac"],
  ])("answers for %j", (config, expected) => {
    expect<string>(placeKindOf(config)).toBe(expected);
  });
});

describe("setupRequirements", () => {
  test("asks for the confinement alone without Docker", () => {
    expect(setupRequirements(false)).toEqual(["confinement"]);
  });

  test("asks for both with Docker", () => {
    expect(setupRequirements(true)).toEqual(["docker", "confinement"]);
  });
});

describe("requiresExactly", () => {
  test.each([
    [{ requires: ["confinement"] as const }, ["confinement"] as const, true],
    [
      { requires: ["confinement", "docker"] as const },
      ["docker", "confinement"] as const,
      true,
    ],
    [
      { requires: ["docker"] as const },
      ["docker", "confinement"] as const,
      false,
    ],
    [
      { requires: ["docker", "confinement"] as const },
      ["confinement"] as const,
      false,
    ],
    [{}, ["confinement"] as const, false],
    [{}, [], true],
  ])("compares %j with %j", (config, expected, answer) => {
    expect(requiresExactly(config, expected)).toBe(answer);
  });
});

describe("needsDocker", () => {
  test.each([
    [{ requires: ["docker"] as const }, true],
    [{ requires: [] }, false],
    [{}, false],
    [null, false],
  ])("answers for %j", (config, expected) => {
    expect(needsDocker(config)).toBe(expected);
  });
});
