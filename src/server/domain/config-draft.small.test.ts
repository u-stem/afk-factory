import { describe, expect, test } from "bun:test";

import type { ClaudeMdParts } from "@/server/domain/claude-md";
import {
  type AgentDraft,
  type ConfigDraft,
  type DraftCheck,
  finishDraft,
  hasShellSymbols,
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

describe("hasShellSymbols", () => {
  test.each([";", "&", "|", "$", "`", "<", ">", "(", ")", "\\", "'", '"', "~"])(
    "finds a shell symbol (%s)",
    (symbol) => {
      expect(hasShellSymbols(`bun test ${symbol} x`)).toBe(true);
    },
  );

  test("accepts a plain command", () => {
    expect(hasShellSymbols("bun run lint --max-warnings=0")).toBe(false);
  });

  test("rejects a home directory path", () => {
    expect(hasShellSymbols("sh ~/bin/x")).toBe(true);
  });

  test("accepts a glob", () => {
    expect(hasShellSymbols("eslint src/**/*.ts")).toBe(false);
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
