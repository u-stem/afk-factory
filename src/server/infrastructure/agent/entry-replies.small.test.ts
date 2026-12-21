import { describe, expect, test } from "bun:test";

import {
  CHANGE_REQUEST_REPLY_KINDS,
  REPLIES_TOTAL_MAX_LENGTH,
  REPLY_BODY_MAX_LENGTH,
} from "@/server/domain/change-request";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { ENTRY_REPLIES_FORMAT } from "@/server/infrastructure/agent/entry-replies";

function reply(entry: number, overrides: Record<string, unknown> = {}) {
  return { entry, kind: "fix", body: `Reply ${entry}`, ...overrides };
}

describe("ENTRY_REPLIES_FORMAT.parse", () => {
  test("reads one reply for each entry", () => {
    const value = { replies: [reply(1), reply(2, { kind: "answer" })] };

    expect(ENTRY_REPLIES_FORMAT.parse(value, 2)).toEqual([
      { entry: 1, kind: "fix", body: "Reply 1" },
      { entry: 2, kind: "answer", body: "Reply 2" },
    ]);
  });

  test("returns the replies in the order of the entries", () => {
    const value = { replies: [reply(2), reply(1)] };

    expect(ENTRY_REPLIES_FORMAT.parse(value, 2)?.map((r) => r.entry)).toEqual([
      1, 2,
    ]);
  });

  test("removes the whitespace around a body", () => {
    const value = { replies: [reply(1, { body: "  Done.\n" })] };

    expect(ENTRY_REPLIES_FORMAT.parse(value, 1)?.[0]?.body).toBe("Done.");
  });

  test("accepts a body of the maximum length", () => {
    const value = {
      replies: [reply(1, { body: "a".repeat(REPLY_BODY_MAX_LENGTH) })],
    };

    expect(ENTRY_REPLIES_FORMAT.parse(value, 1)).toHaveLength(1);
  });

  test.each([
    ["nothing", undefined, 1],
    ["not an object", "done", 1],
    ["no replies", {}, 1],
    ["an empty list", { replies: [] }, 1],
    ["a missing entry", { replies: [reply(1)] }, 2],
    ["an entry that was not sent", { replies: [reply(1), reply(3)] }, 2],
    ["an entry numbered from zero", { replies: [reply(0)] }, 1],
    ["two replies to one entry", { replies: [reply(1), reply(1)] }, 2],
    ["an extra reply", { replies: [reply(1), reply(2)] }, 1],
    ["an entry that is not an integer", { replies: [reply(1.5)] }, 1],
    ["an unknown kind", { replies: [reply(1, { kind: "propose" })] }, 1],
    ["a blank body", { replies: [reply(1, { body: " \n" })] }, 1],
    ["a body that is not a string", { replies: [reply(1, { body: 1 })] }, 1],
    [
      "a body over the maximum length",
      { replies: [reply(1, { body: "a".repeat(REPLY_BODY_MAX_LENGTH + 1) })] },
      1,
    ],
  ])("returns undefined (%s)", (_case, value, count) => {
    expect(ENTRY_REPLIES_FORMAT.parse(value, count)).toBeUndefined();
  });
});

describe("ENTRY_REPLIES_FORMAT.parse with the total length", () => {
  // 1件ずつは上限に収まる、長さが同じ答え。
  function replies(count: number, length: number) {
    return {
      replies: Array.from({ length: count }, (_, index) =>
        reply(index + 1, { body: "a".repeat(length) }),
      ),
    };
  }

  test("accepts replies whose total is the maximum", () => {
    const count = REPLIES_TOTAL_MAX_LENGTH / REPLY_BODY_MAX_LENGTH;

    expect(
      ENTRY_REPLIES_FORMAT.parse(replies(count, REPLY_BODY_MAX_LENGTH), count),
    ).toHaveLength(count);
  });

  test("returns undefined when the total is over the maximum", () => {
    const count = REPLIES_TOTAL_MAX_LENGTH / REPLY_BODY_MAX_LENGTH + 1;

    expect(
      ENTRY_REPLIES_FORMAT.parse(replies(count, REPLY_BODY_MAX_LENGTH), count),
    ).toBeUndefined();
  });
});

describe("ENTRY_REPLIES_FORMAT.jsonSchema", () => {
  const schema = JSON.parse(ENTRY_REPLIES_FORMAT.jsonSchema);
  const item = schema.properties.replies.items;

  test("asks for every field of a reply", () => {
    expect(item.required).toEqual(["entry", "kind", "body"]);
  });

  test("asks for the number of an entry as an integer from 1, with no upper bound", () => {
    expect(item.properties.entry).toEqual({ type: "integer", minimum: 1 });
  });

  test("lets the agent pick one of the kinds of the domain", () => {
    expect(item.properties.kind.enum).toEqual([...CHANGE_REQUEST_REPLY_KINDS]);
  });

  test("tells the agent the limit of the length of a body", () => {
    expect(item.properties.body.maxLength).toBe(REPLY_BODY_MAX_LENGTH);
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(
      satisfiesJsonSchema(ENTRY_REPLIES_FORMAT.jsonSchema, {
        replies: [reply(1)],
        prBody: "## Summary",
      }),
    ).toBe(true);
  });

  test("leaves the blank body to the reader", () => {
    expect(
      satisfiesJsonSchema(ENTRY_REPLIES_FORMAT.jsonSchema, {
        replies: [reply(1, { body: " " })],
      }),
    ).toBe(true);
  });
});

describe("ENTRY_REPLIES_FORMAT.parsePrBody", () => {
  test("reads the updated body next to the replies", () => {
    const value = { replies: [reply(1)], prBody: "## Summary\n\nNew." };

    expect(ENTRY_REPLIES_FORMAT.parsePrBody(value)).toBe("## Summary\n\nNew.");
  });

  test("keeps the whitespace at the start of the body, and removes the whitespace at the end", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parsePrBody({
        replies: [],
        prBody: "    indented first line\n\nText.\n\n",
      }),
    ).toBe("    indented first line\n\nText.");
  });

  test("returns undefined when the body is missing", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parsePrBody({ replies: [reply(1)] }),
    ).toBeUndefined();
  });

  test("returns undefined when the body is only whitespace", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parsePrBody({ replies: [], prBody: " \n " }),
    ).toBeUndefined();
  });

  test("returns undefined when the body is not a string", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parsePrBody({ replies: [], prBody: 3 }),
    ).toBeUndefined();
  });

  test("returns undefined when the value is not an object", () => {
    expect(ENTRY_REPLIES_FORMAT.parsePrBody("done")).toBeUndefined();
  });

  test("keeps the replies readable when the body is not a string", () => {
    const value = { replies: [reply(1)], prBody: 3 };

    expect(ENTRY_REPLIES_FORMAT.parse(value, 1)).toHaveLength(1);
  });
});

describe("ENTRY_REPLIES_FORMAT.prBodyJsonSchema", () => {
  test("asks for the body alone, as a required string", () => {
    const schema: unknown = JSON.parse(ENTRY_REPLIES_FORMAT.prBodyJsonSchema);

    expect(schema).toMatchObject({
      properties: { prBody: { type: "string" } },
      required: ["prBody"],
    });
  });
});

describe("ENTRY_REPLIES_FORMAT.jsonSchema of the body", () => {
  test("offers the body as an optional string", () => {
    const schema: unknown = JSON.parse(ENTRY_REPLIES_FORMAT.jsonSchema);

    expect(schema).toMatchObject({
      properties: { prBody: { type: "string" } },
      required: ["replies"],
    });
  });
});

describe("ENTRY_REPLIES_FORMAT.parseResolvedFindings", () => {
  test("reads the resolved findings next to the replies", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parseResolvedFindings({
        replies: [reply(1)],
        resolvedFindings: [{ finding: 2, commit: "abcdef1" }],
      }),
    ).toEqual([{ finding: 2, commit: "abcdef1" }]);
  });

  test("drops only the items out of the form", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parseResolvedFindings({
        prBody: "b",
        resolvedFindings: [
          { finding: 0, commit: "abcdef1" },
          { finding: 1 },
          "x",
          { finding: 3, commit: "abcdef2" },
        ],
      }),
    ).toEqual([{ finding: 3, commit: "abcdef2" }]);
  });

  test.each([
    ["missing", { replies: [] }],
    ["not an array", { replies: [], resolvedFindings: "1" }],
    ["in a value that is not an object", "done"],
  ])("returns nothing when they are %s", (_name, value) => {
    expect(ENTRY_REPLIES_FORMAT.parseResolvedFindings(value)).toEqual([]);
  });

  test("keeps the replies readable when the resolved findings are out of the form", () => {
    expect(
      ENTRY_REPLIES_FORMAT.parse(
        { replies: [reply(1)], resolvedFindings: 3 },
        1,
      ),
    ).toHaveLength(1);
  });
});
