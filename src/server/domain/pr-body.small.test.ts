import { describe, expect, test } from "bun:test";

import { limitBody, PR_BODY_LIMIT } from "@/server/domain/pr-body";

const CUT_NOTE = "（本文が長いため、ここで省略しました）";

describe("limitBody", () => {
  test("keeps a body within the limit", () => {
    expect(limitBody("a".repeat(PR_BODY_LIMIT))).toBe(
      "a".repeat(PR_BODY_LIMIT),
    );
  });

  test("cuts a body over the limit and says so", () => {
    expect(limitBody("a".repeat(PR_BODY_LIMIT + 1))).toBe(
      `${"a".repeat(PR_BODY_LIMIT)}\n\n${CUT_NOTE}`,
    );
  });

  test("does not cut inside a surrogate pair", () => {
    const body = `${"a".repeat(PR_BODY_LIMIT - 1)}😀tail`;

    expect(limitBody(body)).toBe(
      `${"a".repeat(PR_BODY_LIMIT - 1)}\n\n${CUT_NOTE}`,
    );
  });

  test("closes the code fence that the cut leaves open, before the note", () => {
    const body = `\`\`\`\n${"a".repeat(PR_BODY_LIMIT)}`;

    expect(limitBody(body)).toBe(
      `\`\`\`\n${"a".repeat(PR_BODY_LIMIT - 4)}\n\`\`\`\n\n${CUT_NOTE}`,
    );
  });

  test("closes the code fence that the body itself leaves open", () => {
    expect(limitBody("text\n```ts\ncode")).toBe("text\n```ts\ncode\n```");
  });
});
