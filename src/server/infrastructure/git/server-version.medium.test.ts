import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readServerVersion } from "@/server/infrastructure/git/server-version";

let folder: string;
let repository: string;

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
function gitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: folder,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

function gitOk(args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: repository,
    env: gitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

function commit(message: string): string {
  gitOk(["commit", "--quiet", "--allow-empty", "-m", message]);
  return gitOk(["rev-parse", "HEAD"]);
}

// サーバーが動く環境。git を探せる PATH だけを渡す。
function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "" };
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "server-version-"));
  repository = join(folder, "checkout");
  mkdirSync(repository);
  gitOk(["init", "--quiet", "--initial-branch=main"]);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("readServerVersion", () => {
  test("reads the full commit of HEAD", async () => {
    const head = commit("first");

    expect((await readServerVersion(repository, serverEnv())).commit).toBe(
      head,
    );
  });

  test("has no tag when none points at HEAD", async () => {
    commit("first");

    expect((await readServerVersion(repository, serverEnv())).tag).toBeNull();
  });

  test("reads the release tag that points at HEAD", async () => {
    commit("first");
    gitOk(["tag", "v0.2.0"]);

    expect((await readServerVersion(repository, serverEnv())).tag).toBe(
      "v0.2.0",
    );
  });

  test("reads an annotated release tag", async () => {
    commit("first");
    gitOk(["tag", "-a", "-m", "release", "v0.2.0"]);

    expect((await readServerVersion(repository, serverEnv())).tag).toBe(
      "v0.2.0",
    );
  });

  test("ignores a release tag on an older commit", async () => {
    commit("first");
    gitOk(["tag", "v0.2.0"]);
    commit("second");

    expect((await readServerVersion(repository, serverEnv())).tag).toBeNull();
  });

  test("ignores tags that are not release tags", async () => {
    commit("first");
    for (const tag of ["nightly", "v0.2.0-rc1", "v297"]) gitOk(["tag", tag]);

    expect((await readServerVersion(repository, serverEnv())).tag).toBeNull();
  });

  test("picks the highest version when several release tags point at HEAD", async () => {
    commit("first");
    for (const tag of ["v0.9.0", "v0.10.0", "v0.2.0"]) gitOk(["tag", tag]);

    expect((await readServerVersion(repository, serverEnv())).tag).toBe(
      "v0.10.0",
    );
  });

  test("has no commit and no tag in a folder that is not a checkout", async () => {
    const plain = join(folder, "plain");
    mkdirSync(plain);

    expect(await readServerVersion(plain, serverEnv())).toEqual({
      commit: null,
      tag: null,
    });
  });

  test("has no commit and no tag in a repository without a commit", async () => {
    expect(await readServerVersion(repository, serverEnv())).toEqual({
      commit: null,
      tag: null,
    });
  });

  test("has no commit and no tag when git is not on the PATH", async () => {
    commit("first");

    expect(
      await readServerVersion(repository, { PATH: join(folder, "nowhere") }),
    ).toEqual({ commit: null, tag: null });
  });

  test("does not let GIT_DIR of the caller point at another repository", async () => {
    const head = commit("first");
    const elsewhere = join(folder, "elsewhere");
    mkdirSync(elsewhere);

    const version = await readServerVersion(repository, {
      ...serverEnv(),
      GIT_DIR: elsewhere,
    });

    expect(version.commit).toBe(head);
  });

  test("has no commit and no tag in a plain folder inside another repository", async () => {
    commit("first");
    gitOk(["tag", "v0.2.0"]);
    const nested = join(repository, "unpacked");
    mkdirSync(nested);

    expect(await readServerVersion(nested, serverEnv())).toEqual({
      commit: null,
      tag: null,
    });
  });

  test("reads the version in a linked work tree", async () => {
    const head = commit("first");
    gitOk(["tag", "v0.2.0"]);
    const linked = join(folder, "linked");
    gitOk(["worktree", "add", "--quiet", "--detach", linked]);

    expect(await readServerVersion(linked, serverEnv())).toEqual({
      commit: head,
      tag: "v0.2.0",
    });
  });

  test("has no commit and no tag inside the git directory", async () => {
    commit("first");

    expect(
      await readServerVersion(join(repository, ".git"), serverEnv()),
    ).toEqual({ commit: null, tag: null });
  });

  test("stops a git that ignores the request to end", async () => {
    commit("first");
    const bin = join(folder, "stubborn");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "git"),
      "#!/bin/sh\ntrap '' TERM\nwhile :; do :; done\n",
    );
    chmodSync(join(bin, "git"), 0o755);

    const started = performance.now();
    await readServerVersion(repository, { PATH: bin }, { timeoutMs: 200 });

    expect(performance.now() - started).toBeLessThan(5000);
  });

  test("gives up on a git that does not answer in time", async () => {
    commit("first");
    const bin = join(folder, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), "#!/bin/sh\nexec sleep 30\n");
    chmodSync(join(bin, "git"), 0o755);

    const started = performance.now();
    const version = await readServerVersion(
      repository,
      { PATH: bin },
      { timeoutMs: 200 },
    );

    expect([version, performance.now() - started < 5000]).toEqual([
      { commit: null, tag: null },
      true,
    ]);
  });
});
