import { afterEach, beforeEach, expect, test } from "bun:test";
import { lstat, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunImageFiles } from "@/server/infrastructure/run-image-files";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "run-image-files-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const files = createRunImageFiles();

test("writes an image that only the owner can read", async () => {
  const path = join(root, "run-1", "images", "image-1.png");

  await files.write(path, new Uint8Array([1, 2, 3]));

  expect(await Bun.file(path).bytes()).toEqual(new Uint8Array([1, 2, 3]));
  expect((await lstat(path)).mode & 0o777).toBe(0o600);
  expect((await lstat(join(root, "run-1", "images"))).mode & 0o777).toBe(0o700);
});

test("does not write through a link", async () => {
  const outside = join(root, "outside");
  const path = join(root, "image-1.png");
  await Bun.write(outside, "kept");
  await symlink(outside, path);

  const refused = await files
    .write(path, new Uint8Array([1]))
    .catch((error: unknown) => error);

  expect(refused).toBeInstanceOf(Error);
  expect(await Bun.file(outside).text()).toBe("kept");
});

test("clears the folder, also when it does not exist", async () => {
  const dir = join(root, "images");
  await files.write(join(dir, "image-1.png"), new Uint8Array([1]));

  await files.clear(dir);
  await files.clear(dir);

  expect(await readdir(root)).toEqual([]);
});
