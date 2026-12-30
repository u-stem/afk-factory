import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { readVersion } from "@/cli/version";

const ROOT = join(import.meta.dir, "..", "..");
const PATH = process.env["PATH"] ?? "";

describe("readVersion", () => {
  test("reads the version of package.json", async () => {
    const expected = (await Bun.file(join(ROOT, "package.json")).json())
      .version;

    const info = await readVersion(ROOT, { PATH });

    expect(info.version).toBe(expected);
  });

  test("reads the full commit of the checkout", async () => {
    const info = await readVersion(ROOT, { PATH });

    expect(info.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test("does not let GIT_DIR of the caller point at another repository", async () => {
    const info = await readVersion(ROOT, { PATH, GIT_DIR: "/nonexistent" });

    expect(info.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test("leaves out the commit when git is not on the PATH", async () => {
    const info = await readVersion(ROOT, { PATH: join(ROOT, "nowhere") });

    expect(info.commit).toBeUndefined();
  });

  test("falls back when there is no package.json and no repository", async () => {
    const empty = await mkdtemp(join(tmpdir(), "afktory-version-"));

    const info = await readVersion(empty, { PATH });

    await rm(empty, { recursive: true, force: true });
    expect(info).toEqual({
      version: "unknown",
      tag: undefined,
      commit: undefined,
    });
  });
});

describe("readVersion in a repository with tags", () => {
  async function repository(tags: readonly string[]): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "afktory-version-"));
    const env = {
      PATH,
      HOME: root,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    const git = (args: readonly string[]) => {
      const result = Bun.spawnSync(["git", ...args], { cwd: root, env });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    };
    git(["init", "--quiet"]);
    git(["commit", "--quiet", "--allow-empty", "-m", "first"]);
    for (const tag of tags) git(["tag", tag]);
    return root;
  }

  test("reads the release tag that points at HEAD", async () => {
    const root = await repository(["v0.2.0"]);

    const info = await readVersion(root, { PATH });

    await rm(root, { recursive: true, force: true });
    expect(info.tag).toBe("v0.2.0");
  });

  test("picks the highest version by number", async () => {
    const root = await repository(["v0.9.0", "v0.10.0", "v0.2.0"]);

    const info = await readVersion(root, { PATH });

    await rm(root, { recursive: true, force: true });
    expect(info.tag).toBe("v0.10.0");
  });

  test("ignores tags that are not release tags", async () => {
    const root = await repository(["nightly", "v0.2.0-rc1", "v7"]);

    const info = await readVersion(root, { PATH });

    await rm(root, { recursive: true, force: true });
    expect(info.tag).toBeUndefined();
  });

  test("reads the version of a linked work tree", async () => {
    const root = await repository(["v0.2.0"]);
    const linked = `${root}-linked`;
    Bun.spawnSync(["git", "worktree", "add", "--quiet", "--detach", linked], {
      cwd: root,
      env: { PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
    });

    const info = await readVersion(linked, { PATH });

    await rm(linked, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
    expect(info.tag).toBe("v0.2.0");
  });

  test("has no tag and no commit in a plain folder inside another repository", async () => {
    const root = await repository(["v0.2.0"]);
    const nested = join(root, "unpacked");
    await mkdir(nested);

    const info = await readVersion(nested, { PATH });

    await rm(root, { recursive: true, force: true });
    expect([info.tag, info.commit]).toEqual([undefined, undefined]);
  });

  test("has no commit in a repository that has none yet", async () => {
    const root = await mkdtemp(join(tmpdir(), "afktory-version-"));
    Bun.spawnSync(["git", "init", "--quiet"], {
      cwd: root,
      env: { PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
    });

    const info = await readVersion(root, { PATH });

    await rm(root, { recursive: true, force: true });
    expect(info.commit).toBeUndefined();
  });

  test("stops a git that ignores the request to end", async () => {
    const root = await mkdtemp(join(tmpdir(), "afktory-version-"));
    const bin = join(root, "stubborn");
    await mkdir(bin);
    placeFakeCommand(join(bin, "git"), "trap '' TERM\nwhile :; do :; done");

    const started = performance.now();
    await readVersion(root, { PATH: bin }, { timeoutMs: 200 });
    const elapsed = performance.now() - started;

    await rm(root, { recursive: true, force: true });
    expect(elapsed).toBeLessThan(5000);
  });

  test("picks the highest tag by number, not by the order of git", async () => {
    const root = await repository(["v0.2.0", "v0.10.0", "v0.9.0"]);

    const info = await readVersion(root, { PATH });

    await rm(root, { recursive: true, force: true });
    expect(info.tag).toBe("v0.10.0");
  });
});
