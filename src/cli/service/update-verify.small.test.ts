import { describe, expect, test } from "bun:test";

import { parseOrigin, verifyCheck } from "@/cli/service/update-verify";

describe("parseOrigin", () => {
  test.each([
    "git@github.com:owner/repo.git",
    "git@github.com:owner/repo",
    "ssh://git@github.com/owner/repo.git",
    "ssh://git@github.com:22/owner/repo",
    "https://github.com/owner/repo.git",
    "https://github.com/owner/repo",
    "https://github.com/owner/repo/",
    "https://user@github.com/owner/repo.git",
  ])("reads the owner and the name of %s", (url) => {
    expect(parseOrigin(url)).toEqual({ owner: "owner", name: "repo" });
  });

  test("keeps dots and dashes in the name", () => {
    expect(parseOrigin("git@github.com:my-org/my.repo-x.git")).toEqual({
      owner: "my-org",
      name: "my.repo-x",
    });
  });

  test("ignores the spaces around the url", () => {
    expect(parseOrigin(" git@github.com:owner/repo.git\n")).toEqual({
      owner: "owner",
      name: "repo",
    });
  });

  test.each([
    "git@example.com:owner/repo.git",
    "https://example.com/owner/repo.git",
    "https://github.com/owner",
    "https://github.com/owner/repo/extra",
    "git@github.com:owner/repo?x=1.git",
    "git@github.com:owner/re po.git",
    "/local/path/repo",
    "",
  ])("does not read %p", (url) => {
    expect(parseOrigin(url)).toBeUndefined();
  });
});

describe("verifyCheck", () => {
  const REPOSITORY = { owner: "owner", name: "repo" };

  // 決めた check-runs を答える偽の gh。
  async function verdictOf(
    runs: readonly {
      name: string;
      conclusion: string | null;
      app: string | null;
    }[],
  ) {
    return await verifyCheck(
      async () => ({ code: 0, stdout: JSON.stringify(runs) }),
      "/bin/gh",
      {},
      REPOSITORY,
      "ab".repeat(20),
    );
  }

  const OK = { name: "check", conclusion: "success", app: "github-actions" };
  const BAD = { name: "check", conclusion: "failure", app: "github-actions" };

  test("passes when the only check succeeded", async () => {
    expect(await verdictOf([OK])).toEqual({ kind: "passed" });
  });

  test("passes when every check succeeded", async () => {
    expect(await verdictOf([OK, OK])).toEqual({ kind: "passed" });
  });

  test.each([
    ["first", [OK, BAD]],
    ["last", [BAD, OK]],
  ])("does not pass when a failed check comes %s", async (_name, runs) => {
    expect(await verdictOf(runs)).toEqual({
      kind: "not-passed",
      reason: "check が成功していません（failure）",
    });
  });

  test("does not pass while one of the checks has not finished", async () => {
    expect(await verdictOf([OK, { ...OK, conclusion: null }])).toEqual({
      kind: "not-passed",
      reason: "check が終わっていません",
    });
  });

  test("ignores a check of another app next to a good one", async () => {
    expect(await verdictOf([OK, { ...BAD, app: "other" }])).toEqual({
      kind: "passed",
    });
  });
});
