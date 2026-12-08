import { describe, expect, test } from "bun:test";

import type { ApprovedConfig } from "@/server/domain/config-draft";
import {
  COMMIT_TRAILER,
  countHumanCommits,
  hasCommitTrailer,
} from "@/server/domain/run";
import {
  approvalOf,
  configFileContent,
  decideClaudeMd,
  isSetupRun,
  type SetupApproval,
  setupCommitMessage,
} from "@/server/domain/setup-run";

const CONFIG: ApprovedConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: ["db/**"],
};

function approval(version: number): SetupApproval {
  return { version, config: CONFIG, claudeMd: true };
}

describe("approvalOf", () => {
  test("returns the approval of the current version", () => {
    expect(approvalOf({ setupVersion: 2, setupApproval: approval(2) })).toEqual(
      approval(2),
    );
  });

  test("ignores the approval of an earlier version", () => {
    expect(
      approvalOf({ setupVersion: 3, setupApproval: approval(2) }),
    ).toBeNull();
  });

  test("returns nothing before an approval", () => {
    expect(approvalOf({ setupVersion: 1, setupApproval: null })).toBeNull();
  });
});

describe("isSetupRun", () => {
  test("is true for a run that has a draft", () => {
    expect(
      isSetupRun({
        setupDraft: {
          setup: [],
          checks: [],
          prTemplate: null,
          protectedPaths: [],
          excluded: [],
          removedChecks: [],
          reviewPoints: [],
          claudeMd: null,
        },
      }),
    ).toBe(true);
  });

  test("is false for a run without a draft", () => {
    expect(isSetupRun({ setupDraft: null })).toBe(false);
  });
});

describe("configFileContent", () => {
  test("writes the keys in the order of the config schema, with a final newline", () => {
    expect(configFileContent(CONFIG)).toBe(
      `${JSON.stringify(
        {
          setup: ["bun install"],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: ".github/pull_request_template.md",
          protectedPaths: ["db/**"],
        },
        null,
        2,
      )}\n`,
    );
  });

  test("leaves out the keys that the config does not have", () => {
    const config = {
      ...CONFIG,
      checks: [{ name: "test", run: "bun test", extra: 1 }],
    };

    expect(JSON.parse(configFileContent(config)).checks).toEqual([
      { name: "test", run: "bun test" },
    ]);
  });
});

describe("decideClaudeMd", () => {
  test("adds nothing when the approval has no CLAUDE.md", () => {
    expect(decideClaudeMd(null, null)).toEqual({
      text: null,
      outcome: { kind: "none" },
    });
  });

  test("adds the text when no instruction file exists", () => {
    expect(decideClaudeMd("# web\n", null)).toEqual({
      text: "# web\n",
      outcome: { kind: "added" },
    });
  });

  test("does not add the text when a person wrote an instruction file", () => {
    expect(decideClaudeMd("# web\n", "AGENTS.md")).toEqual({
      text: null,
      outcome: { kind: "exists", path: "AGENTS.md" },
    });
  });
});

describe("setupCommitMessage", () => {
  test("names the config file alone", () => {
    expect(setupCommitMessage({ kind: "none" })).toStartWith(
      "chore: add .afk-factory/config.json\n",
    );
  });

  test("names CLAUDE.md too when it was added", () => {
    expect(setupCommitMessage({ kind: "added" })).toStartWith(
      "chore: add .afk-factory/config.json and CLAUDE.md\n",
    );
  });

  test.each([
    ["exists", { kind: "exists", path: "AGENTS.md" }],
    ["ignored", { kind: "ignored" }],
    ["dropped", { kind: "dropped" }],
  ] as const)("does not name CLAUDE.md when it was %s", (_case, outcome) => {
    expect(setupCommitMessage(outcome)).toStartWith(
      "chore: add .afk-factory/config.json\n",
    );
  });

  test("ends with the trailer that the agent's commits carry", () => {
    expect(hasCommitTrailer(setupCommitMessage({ kind: "none" }))).toBe(true);
  });

  test("is not counted as a commit of a person", () => {
    const message = setupCommitMessage({ kind: "added" });

    expect(countHumanCommits([{ parentCount: 1, message }])).toBe(0);
  });

  test("puts the trailer on its own line after a blank line", () => {
    expect(setupCommitMessage({ kind: "none" })).toEndWith(
      `\n\n${COMMIT_TRAILER}`,
    );
  });
});
