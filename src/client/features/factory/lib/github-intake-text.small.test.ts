import { describe, expect, test } from "bun:test";

import { githubIntakeText } from "@/client/features/factory/lib/github-intake-text";

const NOW = new Date("2026-12-18T03:00:00.000Z");
const TOKYO = "Asia/Tokyo";

function read(overrides: Partial<Parameters<typeof githubIntakeText>[1]> = {}) {
  return {
    enabled: true,
    reading: false,
    lastReadAt: "2026-12-18T02:05:00.000Z",
    failed: false,
    ...overrides,
  };
}

describe("githubIntakeText", () => {
  test("says that a kind that is off is not read", () => {
    expect(githubIntakeText("Issue", read(), false, NOW, TOKYO)).toBe(
      "Issue: 切れているので読みません",
    );
  });

  test("says that it is reading before the last time", () => {
    expect(
      githubIntakeText("PR", read({ reading: true }), true, NOW, TOKYO),
    ).toBe("PR: 読んでいます");
  });

  test("says that nothing has been read yet", () => {
    expect(
      githubIntakeText("Issue", read({ lastReadAt: null }), true, NOW, TOKYO),
    ).toBe("Issue: まだ読んでいません");
  });

  test("gives the time of the last read", () => {
    expect(githubIntakeText("Issue", read(), true, NOW, TOKYO)).toBe(
      "Issue: 12月18日 11:05 に読みました",
    );
  });

  test("adds that a repository could not be read", () => {
    expect(
      githubIntakeText("PR", read({ failed: true }), true, NOW, TOKYO),
    ).toBe(
      "PR: 12月18日 11:05 に読みましたが、読めなかったリポジトリがあります",
    );
  });
});
