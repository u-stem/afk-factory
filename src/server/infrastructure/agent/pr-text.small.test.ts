import { describe, expect, test } from "bun:test";

import { PR_TEXT_FORMAT } from "@/server/infrastructure/agent/pr-text";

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
});
