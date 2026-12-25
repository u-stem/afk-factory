import { describe, expect, test } from "bun:test";

import type { ExtensionTemplate } from "@/server/application/ports/extension-template";
import {
  countTemplatePushFailures,
  GIT_FAILURE_JUDGES,
  isGitNetworkFailure,
} from "@/server/infrastructure/git/git-returned-failures";

describe("isGitNetworkFailure", () => {
  test.each([
    "git fetch failed: fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
    "git fetch failed: Failed to connect to github.com port 443",
    "git clone failed: fatal: early EOF",
    "git fetch failed: The requested URL returned error: 503",
    "git fetch could not run or did not finish",
  ])("accepts %p", (detail) => {
    expect(isGitNetworkFailure(detail)).toBe(true);
  });

  test.each([
    "git fetch failed: The requested URL returned error: 403",
    "git fetch failed: fatal: couldn't find remote ref main",
    "git rev-parse could not run or did not finish",
  ])("refuses %p", (detail) => {
    expect(isGitNetworkFailure(detail)).toBe(false);
  });
});

describe("the failures of the clones", () => {
  test.each([
    [
      { ok: false, detail: "Could not resolve host: github.com" },
      "git_network",
    ],
    [{ ok: false, detail: "fatal: bad object" }, "git_failed"],
    [
      { ok: false, detail: "origin has no default branch", empty: true },
      undefined,
    ],
    [{ ok: true, defaultBranch: "main", sha: "a".repeat(40) }, undefined],
  ] as const)("reads %p", (answer, kind) => {
    expect(GIT_FAILURE_JUDGES.sync?.(answer, ["acme/blog"])).toBe(kind);
  });
});

describe("countTemplatePushFailures", () => {
  const AUTHOR = { name: "a", email: "a@example.com" };

  function setUp(template: ExtensionTemplate["prepare"]) {
    const counted: string[] = [];
    const prepared = countTemplatePushFailures({ prepare: template }, (kind) =>
      counted.push(kind),
    ).prepare(AUTHOR, "unsigned");
    return { prepared, counted };
  }

  test("counts a push that failed, and returns its answer", async () => {
    const failed = { ok: false, detail: "Connection reset by peer" } as const;
    const { prepared, counted } = setUp(() => ({
      ok: true,
      push: () => Promise.resolve(failed),
    }));

    const answer = prepared.ok ? await prepared.push("a/b") : undefined;

    expect([answer, counted]).toEqual([failed, ["git_network"]]);
  });

  test("does not count a push that worked", async () => {
    const { prepared, counted } = setUp(() => ({
      ok: true,
      push: () => Promise.resolve({ ok: true }),
    }));

    const answer = prepared.ok ? await prepared.push("a/b") : undefined;

    expect([answer, counted]).toEqual([{ ok: true }, []]);
  });

  test("does not count a template that cannot be read, because nothing was sent", () => {
    const unreadable = { ok: false, detail: "no template" } as const;

    const { prepared, counted } = setUp(() => unreadable);

    expect([prepared, counted]).toEqual([unreadable, []]);
  });
});
