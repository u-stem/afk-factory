import { describe, expect, test } from "bun:test";

import { PR_BODY_LIMIT } from "@/server/domain/pr-body";
import { PR_OMISSION_LIMITS } from "@/server/domain/pr-omissions";
import {
  PR_TEXT_BODY_MARKER,
  PR_TEXT_OMITTED_MARKER,
  PR_TEXT_TITLE_MARKER,
} from "@/server/domain/pr-text-answer";
import { SETUP_PR_LIMITS } from "@/server/domain/setup-pr";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  PR_TEXT_FORMAT,
  SETUP_PR_TEXT_FORMAT,
} from "@/server/infrastructure/agent/pr-text";

describe("PR_TEXT_FORMAT.parse", () => {
  test("reads the title and the body", () => {
    const value = { title: " feat: add search ", body: "## 何を変えたか" };

    expect(PR_TEXT_FORMAT.parse(value)).toEqual({
      title: "feat: add search",
      body: "## 何を変えたか",
    });
  });

  test.each([
    ["nothing", undefined],
    ["not an object", "feat: add search"],
    ["no body", { title: "feat: add search" }],
    ["no title", { body: "text" }],
    ["blank title", { title: "  ", body: "text" }],
    ["title is not a string", { title: 1, body: "text" }],
  ])("returns undefined (%s)", (_case, value) => {
    expect(PR_TEXT_FORMAT.parse(value)).toBeUndefined();
  });

  test("reads the parts that were left out", () => {
    const omitted = [
      { part: "整理", reason: "設定がない", decidedBy: "human" as const },
    ];

    expect(
      PR_TEXT_FORMAT.parse({ title: "feat: add search", body: "", omitted }),
    ).toEqual({ title: "feat: add search", body: "", omitted });
  });

  test.each([
    ["not a list", "none"],
    [
      "an unknown decider",
      [{ part: "整理", reason: "設定がない", decidedBy: "someone" }],
    ],
    [
      "a part over the limit",
      [
        {
          part: "a".repeat(PR_OMISSION_LIMITS.part + 1),
          reason: "",
          decidedBy: "agent",
        },
      ],
    ],
    [
      "too many parts",
      Array.from({ length: PR_OMISSION_LIMITS.omitted + 1 }, () => ({
        part: "a",
        reason: "b",
        decidedBy: "agent",
      })),
    ],
  ])(
    "keeps the title and the body without the left out parts (%s)",
    (_case, omitted) => {
      expect(
        PR_TEXT_FORMAT.parse({ title: "feat: add search", body: "", omitted }),
      ).toEqual({ title: "feat: add search", body: "" });
    },
  );
});

describe("PR_TEXT_FORMAT.parseText", () => {
  const answer = (title: string, body: string) =>
    `${PR_TEXT_TITLE_MARKER}\n${title}\n${PR_TEXT_BODY_MARKER}\n${body}`;

  test("reads the title and the body of the answer", () => {
    expect(
      PR_TEXT_FORMAT.parseText(answer("feat: add search", "## 概要")),
    ).toEqual({ title: "feat: add search", body: "## 概要" });
  });

  test("returns undefined for an answer that is not in the format", () => {
    expect(PR_TEXT_FORMAT.parseText("feat: add search")).toBeUndefined();
  });

  test("returns undefined for a title that is only spaces", () => {
    expect(PR_TEXT_FORMAT.parseText(answer(" ", "body"))).toBeUndefined();
  });

  const withOmitted = (omitted: string) =>
    [
      PR_TEXT_TITLE_MARKER,
      "feat: add search",
      PR_TEXT_OMITTED_MARKER,
      omitted,
      PR_TEXT_BODY_MARKER,
      "## 概要",
    ].join("\n");

  test("reads the parts that were left out", () => {
    expect(
      PR_TEXT_FORMAT.parseText(
        withOmitted(
          '[{"part":"整理","reason":"設定がない","decidedBy":"agent"}]',
        ),
      ),
    ).toEqual({
      title: "feat: add search",
      body: "## 概要",
      omitted: [{ part: "整理", reason: "設定がない", decidedBy: "agent" }],
    });
  });

  test("keeps the title and the body when the left out parts are not JSON", () => {
    expect(PR_TEXT_FORMAT.parseText(withOmitted("なし"))).toEqual({
      title: "feat: add search",
      body: "## 概要",
    });
  });
});

describe("SETUP_PR_TEXT_FORMAT.parseText", () => {
  const value = {
    title: "chore: add config",
    body: "## 何を変えたか",
    reviewPoints: ["CI でだけ動く検証を入れていない"],
    excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
  };
  const block = (json: unknown) =>
    `\`\`\`json\n${JSON.stringify(json)}\n\`\`\``;

  test("reads the fenced JSON block of the answer", () => {
    expect(SETUP_PR_TEXT_FORMAT.parseText(block(value))).toEqual(value);
  });

  test("returns undefined for an answer without a block", () => {
    expect(SETUP_PR_TEXT_FORMAT.parseText("chore: add config")).toBeUndefined();
  });

  test("returns undefined for a block that does not have the fields", () => {
    expect(
      SETUP_PR_TEXT_FORMAT.parseText(block({ title: "t", body: "b" })),
    ).toBeUndefined();
  });

  test("returns undefined for a point over the limit", () => {
    expect(
      SETUP_PR_TEXT_FORMAT.parseText(
        block({
          ...value,
          reviewPoints: ["p".repeat(SETUP_PR_LIMITS.point + 1)],
        }),
      ),
    ).toBeUndefined();
  });

  test("returns undefined for a block with a raw line break inside a string", () => {
    const text = `\`\`\`json\n{"title": "t\nu", "body": "b", "reviewPoints": [], "excluded": []}\n\`\`\``;

    expect(SETUP_PR_TEXT_FORMAT.parseText(text)).toBeUndefined();
  });

  test("returns undefined for a block over a limit", () => {
    expect(
      SETUP_PR_TEXT_FORMAT.parseText(
        block({ ...value, title: "t".repeat(SETUP_PR_LIMITS.title + 1) }),
      ),
    ).toBeUndefined();
  });
});

describe("SETUP_PR_TEXT_FORMAT.parse", () => {
  const value = {
    title: " chore: add config ",
    body: "## 何を変えたか",
    reviewPoints: ["CI でだけ動く検証を入れていない"],
    excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
  };

  test("reads the title", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.title).toBe("chore: add config");
  });

  test("reads the points that need a decision", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.reviewPoints).toEqual([
      "CI でだけ動く検証を入れていない",
    ]);
  });

  test("reads the commands that were left out with the reasons", () => {
    expect(SETUP_PR_TEXT_FORMAT.parse(value)?.excluded).toEqual([
      { run: "bun e2e", reason: "secrets が要る" },
    ]);
  });

  test.each([
    ["nothing", undefined],
    ["only a title and a body", { title: "chore: add config", body: "" }],
    ["blank title", { ...value, title: " " }],
    ["a point that is not a string", { ...value, reviewPoints: [1] }],
    [
      "a left out command without a reason",
      { ...value, excluded: [{ run: "x" }] },
    ],
  ])("returns undefined (%s)", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeUndefined();
  });

  // 上限を超えた答えは、決まった形でないものとして扱う。実行は失敗にしない。
  test.each([
    ["a title over the limit", { ...value, title: "t".repeat(257) }],
    ["a body over the limit", { ...value, body: "b".repeat(16_001) }],
    [
      "too many points",
      { ...value, reviewPoints: Array.from({ length: 11 }, () => "p") },
    ],
    ["a point over the limit", { ...value, reviewPoints: ["p".repeat(301)] }],
    [
      "too many left out commands",
      {
        ...value,
        excluded: Array.from({ length: 16 }, () => ({ run: "x", reason: "y" })),
      },
    ],
    [
      "a command over the limit",
      { ...value, excluded: [{ run: "x".repeat(201), reason: "y" }] },
    ],
    [
      "a reason over the limit",
      { ...value, excluded: [{ run: "x", reason: "y".repeat(201) }] },
    ],
  ])("returns undefined for %s", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeUndefined();
  });

  test.each([
    ["the title", { ...value, title: "t".repeat(256) }],
    ["the body", { ...value, body: "b".repeat(16_000) }],
    [
      "the points",
      {
        ...value,
        reviewPoints: Array.from({ length: 10 }, () => "p".repeat(300)),
      },
    ],
    [
      "the left out commands",
      {
        ...value,
        excluded: Array.from({ length: 15 }, () => ({
          run: "x".repeat(200),
          reason: "y".repeat(200),
        })),
      },
    ],
  ])("accepts %s at the limit", (_case, input) => {
    expect(SETUP_PR_TEXT_FORMAT.parse(input)).toBeDefined();
  });

  test("reads a title that is within the limit once the spaces are trimmed", () => {
    expect(
      SETUP_PR_TEXT_FORMAT.parse({
        ...value,
        title: ` ${"t".repeat(SETUP_PR_LIMITS.title)} `,
      }),
    ).toBeDefined();
  });
});

describe("PR_TEXT_FORMAT.jsonSchema", () => {
  test("asks for the title, the body and the parts that were left out", () => {
    expect(JSON.parse(PR_TEXT_FORMAT.jsonSchema).required).toEqual([
      "title",
      "body",
      "omitted",
    ]);
  });

  test("asks who left each part out", () => {
    expect(
      JSON.parse(PR_TEXT_FORMAT.jsonSchema).properties.omitted.items.properties
        .decidedBy.enum,
    ).toEqual(["human", "agent"]);
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(
      satisfiesJsonSchema(PR_TEXT_FORMAT.jsonSchema, {
        title: "feat: add search",
        body: "## 何を変えたか",
        omitted: [{ part: "整理", reason: "設定がない", decidedBy: "human" }],
      }),
    ).toBe(true);
  });

  test("leaves the blank title to the reader", () => {
    expect(
      satisfiesJsonSchema(PR_TEXT_FORMAT.jsonSchema, {
        title: "",
        body: "",
        omitted: [],
      }),
    ).toBe(true);
  });
});

describe("SETUP_PR_TEXT_FORMAT.jsonSchema", () => {
  const schema = JSON.parse(SETUP_PR_TEXT_FORMAT.jsonSchema);

  test("asks for the four fields", () => {
    expect(schema.required).toEqual([
      "title",
      "body",
      "reviewPoints",
      "excluded",
    ]);
  });

  test("tells the agent the limits of the title and of the body", () => {
    expect([
      schema.properties.title.maxLength,
      schema.properties.body.maxLength,
    ]).toEqual([SETUP_PR_LIMITS.title, PR_BODY_LIMIT]);
  });

  test("tells the agent the limits of the points", () => {
    expect([
      schema.properties.reviewPoints.maxItems,
      schema.properties.reviewPoints.items.maxLength,
    ]).toEqual([SETUP_PR_LIMITS.reviewPoints, SETUP_PR_LIMITS.point]);
  });

  test("tells the agent the limits of the left out commands", () => {
    expect([
      schema.properties.excluded.maxItems,
      schema.properties.excluded.items.properties.run.maxLength,
      schema.properties.excluded.items.properties.reason.maxLength,
    ]).toEqual([
      SETUP_PR_LIMITS.excluded,
      SETUP_PR_LIMITS.run,
      SETUP_PR_LIMITS.reason,
    ]);
  });

  test("asks for the command and the reason of a left out command", () => {
    expect(schema.properties.excluded.items.required).toEqual([
      "run",
      "reason",
    ]);
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(
      satisfiesJsonSchema(SETUP_PR_TEXT_FORMAT.jsonSchema, {
        title: "chore: add config",
        body: "## 何を変えたか",
        reviewPoints: ["CI でだけ動く検証を入れていない"],
        excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
      }),
    ).toBe(true);
  });

  test("leaves the blank title to the reader", () => {
    expect(
      satisfiesJsonSchema(SETUP_PR_TEXT_FORMAT.jsonSchema, {
        title: "",
        body: "",
        reviewPoints: [],
        excluded: [],
      }),
    ).toBe(true);
  });
});
