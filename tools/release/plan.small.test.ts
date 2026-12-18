import { describe, expect, test } from "bun:test";

import type { Commit } from "./bump";
import { planRelease, type ReleaseGit } from "./plan";

// 失敗した約束の、エラーの文を返す。成功したら、テストが気づけるよう空の文を返す。
async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const SHA = "a".repeat(40);

type FakeOptions = {
  readonly tagsAt?: readonly string[];
  readonly reachable?: readonly string[];
  readonly commits?: readonly Commit[];
  readonly existing?: readonly string[];
};

function fakeGit(options: FakeOptions = {}) {
  const calls: string[] = [];
  const git: ReleaseGit = {
    tagsAt: async () => options.tagsAt ?? [],
    reachableTags: async () => options.reachable ?? [],
    commitsAfter: async (tag) => {
      calls.push(`commitsAfter ${tag}`);
      return options.commits ?? [];
    },
    tagExists: async (name) => (options.existing ?? []).includes(name),
  };
  return { git, calls };
}

function commit(subject: string): Commit {
  return { subject, body: "", isMerge: false };
}

describe("planRelease", () => {
  test("keeps the tag the commit already has", async () => {
    const { git } = fakeGit({ tagsAt: ["v0.3.0"] });

    expect(await planRelease(git, SHA, "0.1.0")).toEqual({
      tag: "v0.3.0",
      tagged: true,
    });
  });

  test("keeps the highest of several tags the commit already has", async () => {
    const { git } = fakeGit({ tagsAt: ["v0.9.0", "v0.10.0"] });

    expect((await planRelease(git, SHA, "0.1.0")).tag).toBe("v0.10.0");
  });

  test("ignores a tag the commit has that is not a release tag", async () => {
    const { git } = fakeGit({ tagsAt: ["nightly"], reachable: ["v0.1.0"] });

    expect(await planRelease(git, SHA, "0.0.1")).toEqual({
      tag: "v0.1.1",
      tagged: false,
    });
  });

  test("raises the patch of the package version for the first release", async () => {
    const { git } = fakeGit();

    expect(await planRelease(git, SHA, "0.1.0")).toEqual({
      tag: "v0.1.1",
      tagged: false,
    });
  });

  test("does not read the history for the first release", async () => {
    const { git, calls } = fakeGit({ commits: [commit("feat: a")] });

    await planRelease(git, SHA, "0.1.0");

    expect(calls).toEqual([]);
  });

  test("starts from the highest reachable tag by number", async () => {
    const { git } = fakeGit({
      reachable: ["v0.9.0", "v0.10.0", "v0.2.0"],
      commits: [commit("fix: a")],
    });

    expect((await planRelease(git, SHA, "0.1.0")).tag).toBe("v0.10.1");
  });

  test("reads the commits after the highest reachable tag", async () => {
    const { git, calls } = fakeGit({
      reachable: ["v0.2.0", "v0.10.0"],
    });

    await planRelease(git, SHA, "0.1.0");

    expect(calls).toEqual(["commitsAfter v0.10.0"]);
  });

  test("raises the minor for a feat after the tag", async () => {
    const { git } = fakeGit({
      reachable: ["v0.2.0"],
      commits: [commit("fix: a"), commit("feat: b")],
    });

    expect((await planRelease(git, SHA, "0.1.0")).tag).toBe("v0.3.0");
  });

  test("raises the patch when only a merge commit follows the tag", async () => {
    const { git } = fakeGit({
      reachable: ["v0.2.0"],
      commits: [{ subject: "Merge pull request #1", body: "", isMerge: true }],
    });

    expect((await planRelease(git, SHA, "0.1.0")).tag).toBe("v0.2.1");
  });

  test("ignores a reachable tag that is not a release tag", async () => {
    const { git } = fakeGit({ reachable: ["nightly", "v0.2"] });

    expect((await planRelease(git, SHA, "0.1.0")).tag).toBe("v0.1.1");
  });

  test("fails when the tag it would make is on another commit", async () => {
    const { git } = fakeGit({ existing: ["v0.1.1"] });

    expect(await messageOf(planRelease(git, SHA, "0.1.0"))).toContain(
      "v0.1.1 already exists on a commit other than",
    );
  });

  test("fails when the package version is not a version", async () => {
    const { git } = fakeGit();

    expect(await messageOf(planRelease(git, SHA, "next"))).toContain(
      'The version of package.json is not X.Y.Z: "next"',
    );
  });
});
