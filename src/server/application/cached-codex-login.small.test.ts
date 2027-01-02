import { expect, test } from "bun:test";

import { createCachedCodexLogin } from "@/server/application/cached-codex-login";
import { LOGIN_CACHE_MS } from "@/server/application/cached-login-status";
import type { CodexLoginState } from "@/server/domain/codex-login-state";

const START = new Date("2027-01-02T09:00:00.000Z");

// 読むたびに、次の答えを順に返す。
function setUp(answers: readonly CodexLoginState[]) {
  const clock = { now: START };
  let reads = 0;
  const login = createCachedCodexLogin(
    {
      check: async () => {
        const answer = answers[reads] ?? "unread";
        reads += 1;
        return answer;
      },
      loginCommand: () => "codex login",
    },
    { now: () => clock.now },
  );
  return { login, clock };
}

test.each([
  ["reuses a logged-in answer", LOGIN_CACHE_MS - 1, "logged_in"],
  ["reads again once the answer has expired", LOGIN_CACHE_MS, "logged_out"],
] as const)("%s", async (_case, laterMs, expected) => {
  const { login, clock } = setUp(["logged_in", "logged_out"]);
  await login.check();
  clock.now = new Date(START.getTime() + laterMs);

  expect(await login.check()).toBe(expected);
});

test.each(["logged_out", "missing", "unread"] as const)(
  "reads again at once after %s",
  async (state) => {
    const { login } = setUp([state, "logged_in"]);

    expect([await login.check(), await login.check()]).toEqual([
      state,
      "logged_in",
    ]);
  },
);

test("gives the login command as it is", () => {
  expect(setUp([]).login.loginCommand()).toBe("codex login");
});
