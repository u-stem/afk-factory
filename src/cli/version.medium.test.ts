import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

  test("reads the short commit of the checkout", async () => {
    const info = await readVersion(ROOT, { PATH });

    expect(info.commit).toMatch(/^[0-9a-f]{7,40}$/);
  });

  test("does not let GIT_DIR of the caller point at another repository", async () => {
    const info = await readVersion(ROOT, { PATH, GIT_DIR: "/nonexistent" });

    expect(info.commit).toMatch(/^[0-9a-f]{7,40}$/);
  });

  test("leaves out the commit when git is not on the PATH", async () => {
    const info = await readVersion(ROOT, { PATH: join(ROOT, "nowhere") });

    expect(info.commit).toBeUndefined();
  });

  test("falls back when there is no package.json and no repository", async () => {
    const empty = await mkdtemp(join(tmpdir(), "afkctl-version-"));

    const info = await readVersion(empty, { PATH });

    await rm(empty, { recursive: true, force: true });
    expect(info).toEqual({ version: "unknown", commit: undefined });
  });
});
