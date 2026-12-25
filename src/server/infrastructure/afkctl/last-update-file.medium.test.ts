import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLastUpdateFile } from "@/server/infrastructure/afkctl/last-update-file";

const AT = "2026-12-25T03:20:00.000Z";

let folder: string;
let path: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "last-update-"));
  path = join(folder, "last-update.json");
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("createLastUpdateFile", () => {
  test("reads the time in the file", async () => {
    await writeFile(path, `{"format":1,"at":"${AT}"}\n`);

    expect(createLastUpdateFile(path).endedAtMs()).toBe(Date.parse(AT));
  });

  test("reads the file again each time", async () => {
    const file = createLastUpdateFile(path);
    const before = file.endedAtMs();
    await writeFile(path, `{"format":1,"at":"${AT}"}\n`);

    expect([before, file.endedAtMs()]).toEqual([null, Date.parse(AT)]);
  });

  test("answers null when there is no file", () => {
    expect(createLastUpdateFile(path).endedAtMs()).toBeNull();
  });

  test("answers null when the path is a folder", () => {
    expect(createLastUpdateFile(folder).endedAtMs()).toBeNull();
  });

  test.each([
    ["an empty file", ""],
    ["a broken file", '{"format":1,'],
    ["another shape", '{"format":1}'],
    ["a format that it does not know", `{"format":2,"at":"${AT}"}`],
    ["a time that cannot be read", '{"format":1,"at":"yesterday"}'],
    [
      "a file that is larger than it can be",
      JSON.stringify({ format: 1, at: AT, more: "x".repeat(20 * 1024) }),
    ],
  ])("answers null for %s", async (_name, text) => {
    await writeFile(path, text);

    expect(createLastUpdateFile(path).endedAtMs()).toBeNull();
  });
});
