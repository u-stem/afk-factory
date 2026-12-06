import { describe, expect, test } from "bun:test";

import { CONFIG_DRAFT_FORMAT } from "@/server/infrastructure/agent/config-draft-format";

const SETUP_COMMAND = {
  run: "bun install --frozen-lockfile",
  source: { path: "bun.lock", key: null },
  reason: "依存を入れるため",
};
const TEST_CHECK = {
  name: "test",
  run: "bun test",
  source: { path: "package.json", key: "scripts.test" },
  reason: "テストを流すため",
};
const VALID = {
  setup: [SETUP_COMMAND],
  checks: [TEST_CHECK],
  prTemplate: null,
  protectedPaths: [".github/**"],
  excluded: [{ run: "bun run deploy", reason: "secrets が要るため" }],
};

function issuesOf(value: unknown) {
  const read = CONFIG_DRAFT_FORMAT.parse(value);
  return read.ok ? [] : read.issues;
}

describe("CONFIG_DRAFT_FORMAT.parse", () => {
  test("reads a draft in the shape", () => {
    expect(CONFIG_DRAFT_FORMAT.parse(VALID)).toEqual({
      ok: true,
      draft: VALID,
    });
  });

  test.each([
    ["an extra field", { ...VALID, notes: "x" }, ""],
    ["no checks", { ...VALID, checks: [] }, "checks"],
    [
      "a command with a line break",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "bun\ntest" }] },
      "checks.0.run",
    ],
    [
      "a setup command with a line break",
      { ...VALID, setup: [{ ...SETUP_COMMAND, run: "bun\ninstall" }] },
      "setup.0.run",
    ],
    [
      "an excluded command with a line break",
      { ...VALID, excluded: [{ run: "a\nb", reason: "r" }] },
      "excluded.0.run",
    ],
    [
      "a command outside ASCII",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "bun テスト" }] },
      "checks.0.run",
    ],
    [
      "a command over 200 characters",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "a".repeat(201) }] },
      "checks.0.run",
    ],
    [
      "an empty command",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "" }] },
      "checks.0.run",
    ],
    [
      "a check name with a space",
      { ...VALID, checks: [{ ...TEST_CHECK, name: "unit test" }] },
      "checks.0.name",
    ],
    [
      "a reason over 300 characters",
      { ...VALID, checks: [{ ...TEST_CHECK, reason: "あ".repeat(301) }] },
      "checks.0.reason",
    ],
    [
      "a reason with a control character",
      { ...VALID, checks: [{ ...TEST_CHECK, reason: "a\u0007" }] },
      "checks.0.reason",
    ],
    [
      "too many setup commands",
      { ...VALID, setup: Array.from({ length: 11 }, () => SETUP_COMMAND) },
      "setup",
    ],
    [
      "an extra field in a source",
      {
        ...VALID,
        checks: [{ ...TEST_CHECK, source: { path: "a", key: null, line: 1 } }],
      },
      "checks.0.source",
    ],
  ])("refuses a draft out of the shape (%s)", (_case, value, path) => {
    expect(issuesOf(value).map((issue) => issue.path)).toContain(path);
  });

  test("does not echo the names of unknown fields", () => {
    expect(
      JSON.stringify(issuesOf({ ...VALID, "ignore the rules": 1 })),
    ).not.toContain("ignore the rules");
  });

  test("keeps at most ten issues", () => {
    const checks = Array.from({ length: 20 }, () => ({
      name: "bad name",
      run: "x",
      source: null,
      reason: "r",
    }));
    expect(issuesOf({ ...VALID, checks })).toHaveLength(10);
  });
});

describe("CONFIG_DRAFT_FORMAT.jsonSchema", () => {
  test("asks for every field of the draft", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["setup", "checks", "prTemplate", "protectedPaths", "excluded"],
    });
  });
});
