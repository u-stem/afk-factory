import { describe, expect, test } from "bun:test";

import type { ClaudeMdParts } from "@/server/domain/claude-md";
import {
  type AgentDraft,
  CONFIG_LIMITS,
  type ConfigDraft,
  configViolations,
  type DraftCheck,
  finishDraft,
  isNoOpCheck,
  isWithoutChecks,
} from "@/server/domain/config-draft";

const TEST_CHECK: DraftCheck = {
  name: "test",
  run: "bun test",
  source: { path: "package.json", key: "scripts.test" },
  reason: "tests",
};

const AGENT_DRAFT: AgentDraft = {
  setup: [
    {
      run: "bun install --frozen-lockfile",
      source: { path: "bun.lock", key: null },
      reason: "lock",
    },
  ],
  checks: [TEST_CHECK],
  prTemplate: null,
  protectedPaths: [],
  excluded: [{ run: "bun run deploy", reason: "needs secrets" }],
  reviewPoints: ["e2e needs a browser"],
  claudeMd: null,
};

const CLAUDE_MD_PARTS: ClaudeMdParts = {
  language: "ja",
  overview: "在庫の API です。",
  commands: [{ purpose: "テストを流す", run: "bun test" }],
  conventions: [],
  pointers: [],
};

const PATHS = new Set(["package.json", "bun.lock"]);
const REPOSITORY = "acme/store";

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

describe("finishDraft", () => {
  test("keeps commands without shell symbols", () => {
    expect(finishDraft(AGENT_DRAFT, PATHS, null, REPOSITORY).checks).toEqual([
      TEST_CHECK,
    ]);
  });

  test("moves a check with shell symbols to the excluded commands", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        checks: [
          TEST_CHECK,
          {
            name: "e2e",
            run: "bun run build && bun run e2e",
            source: null,
            reason: "flows",
          },
        ],
      },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.excluded).toEqual([
      { by: "agent", run: "bun run deploy", reason: "needs secrets" },
      {
        by: "factory",
        rule: "shell_symbols",
        run: "bun run build && bun run e2e",
        reason: "flows",
      },
    ]);
  });

  test("moves a check that checks nothing to the excluded commands", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        excluded: [],
        checks: [
          TEST_CHECK,
          {
            name: "whitespace",
            run: "git diff --check HEAD",
            source: null,
            reason: "whitespace",
          },
        ],
      },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.excluded).toEqual([
      {
        by: "factory",
        rule: "no_op",
        run: "git diff --check HEAD",
        reason: "whitespace",
      },
    ]);
  });

  test("keeps only the checks that check something", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        checks: [
          TEST_CHECK,
          { ...TEST_CHECK, name: "ok", run: "echo ok", reason: "ok" },
        ],
      },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.checks).toEqual([TEST_CHECK]);
  });

  test("keeps a setup command that would check nothing as a check", () => {
    const setup = [{ run: "echo start", source: null, reason: "log" }];

    const draft = finishDraft(
      { ...AGENT_DRAFT, setup },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.setup).toEqual(setup);
  });

  test("keeps the points the agent asks the human to judge", () => {
    expect(
      finishDraft(AGENT_DRAFT, PATHS, null, REPOSITORY).reviewPoints,
    ).toEqual(["e2e needs a browser"]);
  });

  test("moves a setup command with shell symbols to the excluded commands", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        setup: [{ run: "cd app; bun install", source: null, reason: "deps" }],
      },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.setup).toEqual([]);
  });

  test("drops a source whose path is not in the commit", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        checks: [{ ...TEST_CHECK, source: { path: "Makefile", key: "test" } }],
      },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.checks[0]?.source).toBeNull();
  });

  test("keeps a missing source as it is", () => {
    const draft = finishDraft(
      { ...AGENT_DRAFT, checks: [{ ...TEST_CHECK, source: null }] },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.checks[0]?.source).toBeNull();
  });

  test("lists the checks that the previous draft had and this one lacks", () => {
    const previous: ConfigDraft = {
      ...finishDraft(AGENT_DRAFT, PATHS, null, REPOSITORY),
      checks: [
        TEST_CHECK,
        { name: "lint", run: "bun run lint", source: null, reason: "lint" },
      ],
    };

    expect(
      finishDraft(AGENT_DRAFT, PATHS, previous, REPOSITORY).removedChecks,
    ).toEqual(["lint"]);
  });

  test("lists no removed checks for a first draft", () => {
    expect(
      finishDraft(AGENT_DRAFT, PATHS, null, REPOSITORY).removedChecks,
    ).toEqual([]);
  });

  test("has no CLAUDE.md when the agent gave no parts", () => {
    expect(
      finishDraft(AGENT_DRAFT, PATHS, null, REPOSITORY).claudeMd,
    ).toBeNull();
  });

  test("renders the CLAUDE.md parts under the repository name without the owner", () => {
    const draft = finishDraft(
      { ...AGENT_DRAFT, claudeMd: CLAUDE_MD_PARTS },
      PATHS,
      null,
      REPOSITORY,
    );

    expect(draft.claudeMd?.startsWith("# store\n")).toBe(true);
  });

  test("has no CLAUDE.md when the commit has an instruction file", () => {
    const draft = finishDraft(
      { ...AGENT_DRAFT, claudeMd: CLAUDE_MD_PARTS },
      new Set([...PATHS, "AGENTS.md"]),
      null,
      REPOSITORY,
    );

    expect(draft.claudeMd).toBeNull();
  });
});

describe("isWithoutChecks", () => {
  const NO_CHECKS: ConfigDraft = {
    setup: [],
    checks: [],
    prTemplate: null,
    protectedPaths: [],
    excluded: [],
    removedChecks: [],
    reviewPoints: [],
    claudeMd: null,
  };

  test.each([
    ["no checks and no exclusions", NO_CHECKS, true],
    [
      "no checks and only a no-op exclusion",
      {
        ...NO_CHECKS,
        excluded: [
          {
            by: "factory",
            rule: "no_op",
            run: "git status",
            reason: "clean",
          },
        ],
      },
      true,
    ],
    [
      "no checks and only an agent exclusion",
      {
        ...NO_CHECKS,
        excluded: [{ by: "agent", run: "bun run e2e", reason: "browser" }],
      },
      true,
    ],
    [
      "no checks and a shell-symbol exclusion",
      {
        ...NO_CHECKS,
        excluded: [
          {
            by: "factory",
            rule: "shell_symbols",
            run: "bun test && bun lint",
            reason: "tests",
          },
        ],
      },
      false,
    ],
    ["a check", { ...NO_CHECKS, checks: [TEST_CHECK] }, false],
  ] satisfies [string, ConfigDraft, boolean][])(
    "answers for a draft with %s",
    (_label, draft, expected) => {
      expect(isWithoutChecks(draft)).toBe(expected);
    },
  );
});

describe("configViolations", () => {
  const OK = {
    setup: ["bun install --frozen-lockfile"],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: ".github/pull_request_template.md",
    protectedPaths: ["db/**"],
  };

  test("accepts a config that keeps every rule", () => {
    expect(configViolations(OK)).toEqual([]);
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
