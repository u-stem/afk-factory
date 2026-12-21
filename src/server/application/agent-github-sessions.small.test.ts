import { describe, expect, test } from "bun:test";

import { createAgentGithubSessions } from "@/server/application/agent-github-sessions";

// 呼ぶたびに、次の値を返す。
function tokens(): () => string {
  let count = 0;
  return () => `token-${++count}`;
}

function setUp(
  options: { active?: (runId: string) => boolean; callLimit?: number } = {},
) {
  return createAgentGithubSessions({
    nextToken: tokens(),
    isActive: options.active ?? (() => true),
    callLimit: options.callLimit ?? 3,
  });
}

const BLOG_OK = {
  ok: true,
  repository: "acme/blog",
  scope: null,
  reviewedPullRequest: null,
} as const;
const SHOP_OK = {
  ok: true,
  repository: "acme/shop",
  scope: null,
  reviewedPullRequest: null,
} as const;
const UNKNOWN = { ok: false, reason: "unknown_session" } as const;
const OVER_LIMIT = { ok: false, reason: "call_limit" } as const;

describe("createAgentGithubSessions", () => {
  test("gives the repository of the run to the token that open returns", () => {
    const sessions = setUp();
    const token = sessions.open("run-1", "acme/blog");

    expect(sessions.use(token)).toEqual(BLOG_OK);
  });

  test("gives the scope that the run was opened with to the token", () => {
    const sessions = setUp();
    const scope = {
      pullRequestNumber: 31,
      pullRequestId: "PR_1",
      headSha: "a".repeat(40),
      viewerLogin: "me",
    };
    const token = sessions.open("run-1", "acme/blog", scope);

    expect(sessions.use(token)).toEqual({ ...BLOG_OK, scope });
  });

  test("gives the number of the pull request that a read-only review reads whole", () => {
    const sessions = setUp();
    const token = sessions.open("run-1", "acme/blog", undefined, 31);

    expect(sessions.use(token)).toEqual({
      ...BLOG_OK,
      reviewedPullRequest: 31,
    });
  });

  test("keeps the number of the reviewed pull request when a run opens a new token", () => {
    const sessions = setUp();
    sessions.open("run-1", "acme/blog", undefined, 31);
    const fresh = sessions.open("run-1", "acme/blog", undefined, 31);

    expect(sessions.use(fresh)).toMatchObject({ reviewedPullRequest: 31 });
  });

  test("does not give the number of another run to a run without one", () => {
    const sessions = setUp();
    sessions.open("run-1", "acme/blog", undefined, 31);
    const other = sessions.open("run-2", "acme/blog");

    expect(sessions.use(other)).toMatchObject({ reviewedPullRequest: null });
  });

  test("gives each run its own token", () => {
    const sessions = setUp();
    const first = sessions.open("run-1", "acme/blog");
    const second = sessions.open("run-2", "acme/shop");

    expect(first).not.toBe(second);
  });

  test("gives each token the repository of its own run", () => {
    const sessions = setUp();
    sessions.open("run-1", "acme/blog");
    const second = sessions.open("run-2", "acme/shop");

    expect(sessions.use(second)).toEqual(SHOP_OK);
  });

  test("refuses a token it never gave", () => {
    const sessions = setUp();

    expect(sessions.use("guess")).toEqual(UNKNOWN);
  });

  test("stops the previous token of a run when it opens a new one", () => {
    const sessions = setUp();
    const old = sessions.open("run-1", "acme/blog");
    sessions.open("run-1", "acme/blog");

    expect(sessions.use(old)).toEqual(UNKNOWN);
  });

  test("keeps the new token of a run that was opened again", () => {
    const sessions = setUp();
    sessions.open("run-1", "acme/blog");
    const fresh = sessions.open("run-1", "acme/blog");

    expect(sessions.use(fresh)).toEqual(BLOG_OK);
  });

  test("carries the count of a run over to its new token", () => {
    const sessions = setUp({ callLimit: 1 });
    const old = sessions.open("run-1", "acme/blog");
    sessions.use(old);
    const fresh = sessions.open("run-1", "acme/blog");

    expect(sessions.use(fresh)).toEqual(OVER_LIMIT);
  });

  test("keeps the token of another run when a run opens a new one", () => {
    const sessions = setUp();
    const other = sessions.open("run-2", "acme/shop");
    sessions.open("run-1", "acme/blog");

    expect(sessions.use(other)).toEqual(SHOP_OK);
  });

  test("allows the calls up to the limit", () => {
    const sessions = setUp({ callLimit: 2 });
    const token = sessions.open("run-1", "acme/blog");
    sessions.use(token);

    expect(sessions.use(token)).toEqual(BLOG_OK);
  });

  test("refuses the call over the limit", () => {
    const sessions = setUp({ callLimit: 2 });
    const token = sessions.open("run-1", "acme/blog");
    sessions.use(token);
    sessions.use(token);

    expect(sessions.use(token)).toEqual(OVER_LIMIT);
  });

  test("keeps refusing after the limit is reached", () => {
    const sessions = setUp({ callLimit: 1 });
    const token = sessions.open("run-1", "acme/blog");
    sessions.use(token);
    sessions.use(token);

    expect(sessions.use(token)).toEqual(OVER_LIMIT);
  });

  test("counts the calls of each token on its own", () => {
    const sessions = setUp({ callLimit: 1 });
    const first = sessions.open("run-1", "acme/blog");
    const second = sessions.open("run-2", "acme/shop");
    sessions.use(first);

    expect(sessions.use(second)).toEqual(SHOP_OK);
  });

  test("refuses a token whose run is no longer active", () => {
    const active = new Set(["run-1"]);
    const sessions = setUp({ active: (runId) => active.has(runId) });
    const token = sessions.open("run-1", "acme/blog");
    active.delete("run-1");

    expect(sessions.use(token)).toEqual(UNKNOWN);
  });

  test("keeps refusing a token whose run became active again", () => {
    const active = new Set(["run-1"]);
    const sessions = setUp({ active: (runId) => active.has(runId) });
    const token = sessions.open("run-1", "acme/blog");
    active.delete("run-1");
    sessions.use(token);
    active.add("run-1");

    expect(sessions.use(token)).toEqual(UNKNOWN);
  });

  test("forgets the sessions of runs that are no longer active on open", () => {
    const active = new Set(["run-1", "run-2"]);
    const sessions = setUp({ active: (runId) => active.has(runId) });
    const gone = sessions.open("run-1", "acme/blog");
    active.delete("run-1");
    sessions.open("run-2", "acme/shop");
    active.add("run-1");

    expect(sessions.use(gone)).toEqual(UNKNOWN);
  });

  test("keeps the sessions of runs that are still active on open", () => {
    const sessions = setUp();
    const kept = sessions.open("run-1", "acme/blog");
    sessions.open("run-2", "acme/shop");

    expect(sessions.use(kept)).toEqual(BLOG_OK);
  });
});

describe("peek", () => {
  const SCOPE = {
    pullRequestNumber: 31,
    pullRequestId: "PR_1",
    headSha: "a".repeat(40),
    viewerLogin: "me",
  };

  test("tells that a session without a scope has none", () => {
    const sessions = setUp();
    const token = sessions.open("run-1", "acme/blog");

    expect(sessions.peek(token)).toEqual({
      ok: true,
      runId: "run-1",
      repository: "acme/blog",
      scope: null,
      reviewedPullRequest: null,
    });
  });

  test("gives the scope that the run was opened with", () => {
    const sessions = setUp();
    const token = sessions.open("run-1", "acme/blog", SCOPE);

    expect(sessions.peek(token)).toEqual({
      ok: true,
      runId: "run-1",
      repository: "acme/blog",
      scope: SCOPE,
      reviewedPullRequest: null,
    });
  });

  test("gives the number of the reviewed pull request", () => {
    const sessions = setUp();
    const token = sessions.open("run-1", "acme/blog", undefined, 31);

    expect(sessions.peek(token)).toEqual({
      ok: true,
      runId: "run-1",
      repository: "acme/blog",
      scope: null,
      reviewedPullRequest: 31,
    });
  });

  test("does not count against the limit of calls", () => {
    const sessions = setUp({ callLimit: 1 });
    const token = sessions.open("run-1", "acme/blog");
    sessions.peek(token);
    sessions.peek(token);

    expect(sessions.use(token)).toEqual(BLOG_OK);
  });

  test("refuses a token it never gave", () => {
    const sessions = setUp();

    expect(sessions.peek("guess")).toEqual({ ok: false });
  });

  test("refuses a token whose run is no longer active", () => {
    const active = new Set(["run-1"]);
    const sessions = setUp({ active: (runId) => active.has(runId) });
    const token = sessions.open("run-1", "acme/blog");
    active.delete("run-1");

    expect(sessions.peek(token)).toEqual({ ok: false });
  });

  test("keeps the token of a run that is not active, so that use works when it is active again", () => {
    const active = new Set(["run-1"]);
    const sessions = setUp({ active: (runId) => active.has(runId) });
    const token = sessions.open("run-1", "acme/blog");
    active.delete("run-1");
    sessions.peek(token);
    active.add("run-1");

    expect(sessions.use(token)).toEqual(BLOG_OK);
  });

  test("still answers after the limit of calls is reached", () => {
    const sessions = setUp({ callLimit: 1 });
    const token = sessions.open("run-1", "acme/blog", SCOPE);
    sessions.use(token);

    expect(sessions.peek(token)).toEqual({
      ok: true,
      runId: "run-1",
      repository: "acme/blog",
      scope: SCOPE,
      reviewedPullRequest: null,
    });
  });
});
