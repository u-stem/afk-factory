import { describe, expect, test } from "bun:test";

import {
  type AgentDraft,
  type ConfigDraft,
  type DraftCheck,
  finishDraft,
  hasShellSymbols,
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
};

const PATHS = new Set(["package.json", "bun.lock"]);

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

describe("finishDraft", () => {
  test("keeps commands without shell symbols", () => {
    expect(finishDraft(AGENT_DRAFT, PATHS, null).checks).toEqual([TEST_CHECK]);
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
    );

    expect(draft.excluded).toEqual([
      { by: "agent", run: "bun run deploy", reason: "needs secrets" },
      { by: "factory", run: "bun run build && bun run e2e", reason: "flows" },
    ]);
  });

  test("moves a setup command with shell symbols to the excluded commands", () => {
    const draft = finishDraft(
      {
        ...AGENT_DRAFT,
        setup: [{ run: "cd app; bun install", source: null, reason: "deps" }],
      },
      PATHS,
      null,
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
    );

    expect(draft.checks[0]?.source).toBeNull();
  });

  test("keeps a missing source as it is", () => {
    const draft = finishDraft(
      { ...AGENT_DRAFT, checks: [{ ...TEST_CHECK, source: null }] },
      PATHS,
      null,
    );

    expect(draft.checks[0]?.source).toBeNull();
  });

  test("lists the checks that the previous draft had and this one lacks", () => {
    const previous: ConfigDraft = {
      ...finishDraft(AGENT_DRAFT, PATHS, null),
      checks: [
        TEST_CHECK,
        { name: "lint", run: "bun run lint", source: null, reason: "lint" },
      ],
    };

    expect(finishDraft(AGENT_DRAFT, PATHS, previous).removedChecks).toEqual([
      "lint",
    ]);
  });

  test("lists no removed checks for a first draft", () => {
    expect(finishDraft(AGENT_DRAFT, PATHS, null).removedChecks).toEqual([]);
  });
});
