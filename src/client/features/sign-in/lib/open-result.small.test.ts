import { describe, expect, test } from "bun:test";

import { openSignInResult } from "@/client/features/sign-in/lib/open-result";

describe("openSignInResult", () => {
  test.each([
    ["opened", 204, "opened"],
    // 直前に開いているので、続けて開かなかった。
    ["too soon after an opening", 429, "opened"],
    ["an OS that cannot open", 501, "unavailable"],
    ["a command that failed", 503, "unavailable"],
    ["a refused request", 403, "unreachable"],
    ["a server error", 500, "unreachable"],
    ["no answer", undefined, "unreachable"],
  ] as const)("reads %s", (_case, status, expected) => {
    expect(openSignInResult(status)).toBe(expected);
  });
});
