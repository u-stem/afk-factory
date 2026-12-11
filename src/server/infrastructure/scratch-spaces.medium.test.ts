import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  clearScratchSpaces,
  createScratchSpaces,
} from "@/server/infrastructure/scratch-spaces";

let root: string;
let counter: number;

const ids = { generate: () => `space-${++counter}` };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "afk-scratch-"));
  counter = 0;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("createScratchSpaces", () => {
  test("opens an empty folder under the root", async () => {
    const space = await createScratchSpaces({ dir: root, ids }).open();

    expect(space.dir).toBe(join(root, "space-1"));
  });

  test("makes the folder readable and writable only by its owner", async () => {
    const space = await createScratchSpaces({ dir: root, ids }).open();

    expect(statSync(space.dir).mode & 0o777).toBe(0o700);
  });

  test("puts the log file inside the folder", async () => {
    const space = await createScratchSpaces({ dir: root, ids }).open();

    expect(space.logFile).toBe(join(space.dir, "agent.jsonl"));
  });

  test("opens a different folder every time", async () => {
    const spaces = createScratchSpaces({ dir: root, ids });
    const first = await spaces.open();
    const second = await spaces.open();

    expect(second.dir).not.toBe(first.dir);
  });

  test("creates the root when it does not exist yet", async () => {
    const space = await createScratchSpaces({
      dir: join(root, "missing"),
      ids,
    }).open();

    expect(existsSync(space.dir)).toBe(true);
  });

  test("removes the folder with its contents", async () => {
    const space = await createScratchSpaces({ dir: root, ids }).open();
    await Bun.write(join(space.dir, "ext", "instructions.md"), "x");

    await space.remove();

    expect(existsSync(space.dir)).toBe(false);
  });

  test("removes a folder that is already gone without failing", async () => {
    const space = await createScratchSpaces({ dir: root, ids }).open();
    await space.remove();

    await space.remove();

    expect(existsSync(space.dir)).toBe(false);
  });

  test("leaves the other folders alone when one is removed", async () => {
    const spaces = createScratchSpaces({ dir: root, ids });
    const first = await spaces.open();
    const second = await spaces.open();

    await first.remove();

    expect(existsSync(second.dir)).toBe(true);
  });
});

describe("clearScratchSpaces", () => {
  test("removes the leftovers and keeps the root", async () => {
    const left = await createScratchSpaces({ dir: root, ids }).open();

    await clearScratchSpaces(root);

    expect([existsSync(left.dir), existsSync(root)]).toEqual([false, true]);
  });

  test("creates the root when it does not exist", async () => {
    const missing = join(root, "missing");

    await clearScratchSpaces(missing);

    expect(existsSync(missing)).toBe(true);
  });
});
