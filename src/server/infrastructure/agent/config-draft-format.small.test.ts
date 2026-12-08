import { describe, expect, test } from "bun:test";

import { z } from "zod";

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
  reviewPoints: ["e2e はブラウザが要るので外しました"],
  claudeMd: null,
};
const CLAUDE_MD = {
  language: "ja",
  overview: "在庫の API です。",
  commands: [{ purpose: "テストを流す", run: "bun test" }],
  conventions: ["日付は UTC で持つ。"],
  pointers: [{ path: "docs", about: "設計の文書" }],
} as const;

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
      "a command of only spaces",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "   " }] },
      "checks.0.run",
    ],
    [
      "a protected path with a line break",
      { ...VALID, protectedPaths: ["a\nb"] },
      "protectedPaths.0",
    ],
    [
      "a pr template with a line break",
      { ...VALID, prTemplate: "a\nb" },
      "prTemplate",
    ],
    [
      "a source path with a line break",
      {
        ...VALID,
        checks: [{ ...TEST_CHECK, source: { path: "a\nb", key: null } }],
      },
      "checks.0.source.path",
    ],
    [
      "an empty check name",
      { ...VALID, checks: [{ ...TEST_CHECK, name: "" }] },
      "checks.0.name",
    ],
    [
      "a check name over 40 characters",
      { ...VALID, checks: [{ ...TEST_CHECK, name: "a".repeat(41) }] },
      "checks.0.name",
    ],
    [
      "too many checks",
      { ...VALID, checks: Array.from({ length: 21 }, () => TEST_CHECK) },
      "checks",
    ],
    [
      "too many excluded commands",
      {
        ...VALID,
        excluded: Array.from({ length: 21 }, () => VALID.excluded[0]),
      },
      "excluded",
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
      "too many review points",
      { ...VALID, reviewPoints: ["a", "b", "c", "d"] },
      "reviewPoints",
    ],
    [
      "an empty review point",
      { ...VALID, reviewPoints: [""] },
      "reviewPoints.0",
    ],
    [
      "a review point of only spaces",
      { ...VALID, reviewPoints: ["   "] },
      "reviewPoints.0",
    ],
    [
      "a review point over 200 characters",
      { ...VALID, reviewPoints: ["あ".repeat(201)] },
      "reviewPoints.0",
    ],
    [
      "a review point with a line break",
      { ...VALID, reviewPoints: ["a\nb"] },
      "reviewPoints.0",
    ],
    [
      "no review points field",
      {
        setup: VALID.setup,
        checks: VALID.checks,
        prTemplate: VALID.prTemplate,
        protectedPaths: VALID.protectedPaths,
        excluded: VALID.excluded,
      },
      "reviewPoints",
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

  test.each([
    [
      "a Japanese protected path",
      { ...VALID, protectedPaths: ["docs/設計/**"] },
    ],
    [
      "a Japanese pr template",
      { ...VALID, prTemplate: ".github/テンプレート.md" },
    ],
    [
      "a Japanese source path",
      {
        ...VALID,
        checks: [{ ...TEST_CHECK, source: { path: "設計/a.md", key: null } }],
      },
    ],
    [
      "a check name of 40 characters",
      { ...VALID, checks: [{ ...TEST_CHECK, name: "a".repeat(40) }] },
    ],
    [
      "20 checks",
      { ...VALID, checks: Array.from({ length: 20 }, () => TEST_CHECK) },
    ],
    [
      "20 excluded commands",
      {
        ...VALID,
        excluded: Array.from({ length: 20 }, () => VALID.excluded[0]),
      },
    ],
    [
      "a command of 200 characters",
      { ...VALID, checks: [{ ...TEST_CHECK, run: "a".repeat(200) }] },
    ],
    ["no checks", { ...VALID, checks: [] }],
    ["no review points", { ...VALID, reviewPoints: [] }],
    ["3 review points", { ...VALID, reviewPoints: ["a", "b", "c"] }],
    [
      "a review point of 200 characters",
      { ...VALID, reviewPoints: ["あ".repeat(200)] },
    ],
  ])("accepts a draft at the edge of the shape (%s)", (_case, value) => {
    expect(CONFIG_DRAFT_FORMAT.parse(value).ok).toBe(true);
  });

  test("reads a CLAUDE.md draft", () => {
    expect(
      CONFIG_DRAFT_FORMAT.parse({ ...VALID, claudeMd: CLAUDE_MD }),
    ).toEqual({
      ok: true,
      draft: { ...VALID, claudeMd: CLAUDE_MD },
    });
  });

  test("reads a missing CLAUDE.md draft as null", () => {
    const { claudeMd: _omitted, ...withoutClaudeMd } = VALID;
    expect(CONFIG_DRAFT_FORMAT.parse(withoutClaudeMd)).toEqual({
      ok: true,
      draft: VALID,
    });
  });

  test("does not check the length of a CLAUDE.md sentence in the shape", () => {
    const long = { ...CLAUDE_MD, overview: "あ".repeat(1000) };
    expect(CONFIG_DRAFT_FORMAT.parse({ ...VALID, claudeMd: long })).toEqual({
      ok: true,
      draft: { ...VALID, claudeMd: long },
    });
  });

  test("keeps a CLAUDE.md draft with a language other than ja and en", () => {
    const french = { ...CLAUDE_MD, language: "fr" };
    expect(CONFIG_DRAFT_FORMAT.parse({ ...VALID, claudeMd: french })).toEqual({
      ok: true,
      draft: { ...VALID, claudeMd: french },
    });
  });

  test.each([
    ["a string", "CLAUDE.md"],
    ["an array", []],
    ["a missing overview", { ...CLAUDE_MD, overview: undefined }],
    ["a language that is not a string", { ...CLAUDE_MD, language: 1 }],
    ["commands that are not a list", { ...CLAUDE_MD, commands: "bun test" }],
    [
      "a command without a run",
      { ...CLAUDE_MD, commands: [{ purpose: "テスト" }] },
    ],
    ["a convention that is not a string", { ...CLAUDE_MD, conventions: [1] }],
    ["a pointer without a path", { ...CLAUDE_MD, pointers: [{ about: "x" }] }],
  ])(
    "reads a CLAUDE.md draft out of the shape as null (%s)",
    (_case, claudeMd) => {
      expect(CONFIG_DRAFT_FORMAT.parse({ ...VALID, claudeMd })).toEqual({
        ok: true,
        draft: VALID,
      });
    },
  );

  test("does not report a CLAUDE.md draft out of the shape", () => {
    expect(issuesOf({ ...VALID, claudeMd: "CLAUDE.md" })).toEqual([]);
  });

  test("reports only the config issues when CLAUDE.md is out of the shape too", () => {
    expect(
      issuesOf({
        ...VALID,
        checks: [{ ...TEST_CHECK, name: "" }],
        claudeMd: 1,
      }).map((issue) => issue.path),
    ).toEqual(["checks.0.name"]);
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
      required: [
        "setup",
        "checks",
        "prTemplate",
        "protectedPaths",
        "excluded",
        "reviewPoints",
        "claudeMd",
      ],
    });
  });

  // zod の上限と食い違わないことを、境界の値で確かめる。
  test("keeps the caps of the list fields in step with zod", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      properties: {
        setup: { maxItems: 10 },
        checks: { minItems: 0, maxItems: 20 },
        protectedPaths: { maxItems: 20, items: { maxLength: 200 } },
        excluded: { maxItems: 20 },
        prTemplate: { maxLength: 200 },
        reviewPoints: {
          maxItems: 3,
          items: { minLength: 1, maxLength: 200 },
        },
      },
    });
  });

  test("asks for CLAUDE.md parts that may be null", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      properties: {
        claudeMd: {
          type: ["object", "null"],
          additionalProperties: false,
          required: [
            "language",
            "overview",
            "commands",
            "conventions",
            "pointers",
          ],
        },
      },
    });
  });

  test("keeps the caps of the CLAUDE.md parts in step with the limits", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      properties: {
        claudeMd: {
          properties: {
            language: { enum: ["ja", "en"] },
            overview: { maxLength: 400 },
            commands: {
              maxItems: 12,
              items: {
                required: ["purpose", "run"],
                properties: {
                  purpose: { maxLength: 120 },
                  run: { maxLength: 200 },
                },
              },
            },
            conventions: { maxItems: 15, items: { maxLength: 300 } },
            pointers: {
              maxItems: 10,
              items: {
                required: ["path", "about"],
                properties: {
                  path: { maxLength: 200 },
                  about: { maxLength: 120 },
                },
              },
            },
          },
        },
      },
    });
  });

  test("keeps the required keys of an entry in step with zod", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      properties: {
        setup: { items: { required: ["run", "source", "reason"] } },
        checks: { items: { required: ["name", "run", "source", "reason"] } },
        excluded: { items: { required: ["run", "reason"] } },
      },
    });
  });

  test("keeps the length caps of a check entry in step with zod", () => {
    const schema: unknown = JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema);
    expect(schema).toMatchObject({
      properties: {
        checks: {
          items: {
            properties: {
              run: { maxLength: 200 },
              reason: { maxLength: 300 },
              source: {
                properties: {
                  path: { maxLength: 200 },
                  key: { maxLength: 100 },
                },
              },
            },
          },
        },
      },
    });
  });

  test("refuses a review point of only spaces in the schema too", () => {
    const shape = z.object({
      properties: z.object({
        reviewPoints: z.object({
          items: z.object({ pattern: z.string() }),
        }),
      }),
    });
    const { pattern } = shape.parse(JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema))
      .properties.reviewPoints.items;
    expect(new RegExp(pattern).test("   ")).toBe(false);
  });

  test("refuses a command of only spaces in the schema too", () => {
    const shape = z.object({
      properties: z.object({
        checks: z.object({
          items: z.object({
            properties: z.object({ run: z.object({ pattern: z.string() }) }),
          }),
        }),
      }),
    });
    const { pattern } = shape.parse(JSON.parse(CONFIG_DRAFT_FORMAT.jsonSchema))
      .properties.checks.items.properties.run;
    expect(new RegExp(pattern).test("   ")).toBe(false);
  });
});
