import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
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

describe("createScratchSpaces fails closed", () => {
  test("refuses a folder that already exists", async () => {
    const spaces = createScratchSpaces({
      dir: root,
      ids: { generate: () => "same" },
    });
    await spaces.open();

    const second = await spaces.open().then(
      () => "opened",
      () => "refused",
    );

    expect(second).toBe("refused");
  });

  test("leaves the content of a folder that already exists", async () => {
    const spaces = createScratchSpaces({
      dir: root,
      ids: { generate: () => "same" },
    });
    const first = await spaces.open();
    await Bun.write(join(first.dir, "keep"), "x");

    await spaces.open().catch(() => undefined);

    expect(existsSync(join(first.dir, "keep"))).toBe(true);
  });
});

const NOW = new Date("2026-12-11T12:00:00.000Z");
const HOUR_AGO = new Date(NOW.getTime() - 60 * 60 * 1000);
const A_MINUTE_AGO = new Date(NOW.getTime() - 60 * 1000);

// 生成した ID の形の名前。
const UUID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const OTHER_UUID = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";

// 中身のあるフォルダを作り、更新時刻を決める。
function folderAt(name: string, modified: Date): string {
  const path = join(root, name);
  mkdirSync(join(path, "ext"), { recursive: true });
  writeFileSync(join(path, "ext", "instructions.md"), "x");
  utimesSync(path, modified, modified);
  return path;
}

describe("clearScratchSpaces", () => {
  test("removes an old folder that has the shape of a generated name", async () => {
    const left = folderAt(UUID, HOUR_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(left)).toBe(false);
  });

  test("keeps the root", async () => {
    folderAt(UUID, HOUR_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(root)).toBe(true);
  });

  test("keeps a recent folder, which another server may be using", async () => {
    const recent = folderAt(UUID, A_MINUTE_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(recent)).toBe(true);
  });

  test("removes only the old one when old and recent folders are mixed", async () => {
    const old = folderAt(UUID, HOUR_AGO);
    folderAt(OTHER_UUID, A_MINUTE_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(old)).toBe(false);
  });

  test("keeps an old folder whose name is not a generated one", async () => {
    const other = folderAt("my-notes", HOUR_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(other)).toBe(true);
  });

  test("keeps an old file that has the shape of a generated name", async () => {
    const file = join(root, UUID);
    writeFileSync(file, "x");
    utimesSync(file, HOUR_AGO, HOUR_AGO);

    await clearScratchSpaces(root, NOW);

    expect(existsSync(file)).toBe(true);
  });

  test("does not follow a link that has the shape of a generated name", async () => {
    const outside = mkdtempSync(join(tmpdir(), "afk-outside-"));
    writeFileSync(join(outside, "precious"), "x");
    symlinkSync(outside, join(root, UUID));
    lutimesSync(join(root, UUID), HOUR_AGO, HOUR_AGO);

    await clearScratchSpaces(root, NOW);

    const kept = existsSync(join(outside, "precious"));
    rmSync(outside, { recursive: true, force: true });
    expect(kept).toBe(true);
  });

  test("leaves a root that is a link alone", async () => {
    const outside = mkdtempSync(join(tmpdir(), "afk-outside-"));
    const left = join(outside, UUID);
    mkdirSync(left);
    utimesSync(left, HOUR_AGO, HOUR_AGO);
    const link = join(root, "link");
    symlinkSync(outside, link);

    await clearScratchSpaces(link, NOW);

    const kept = existsSync(left);
    rmSync(outside, { recursive: true, force: true });
    expect(kept).toBe(true);
  });

  test("creates the root when it does not exist", async () => {
    const missing = join(root, "missing");

    await clearScratchSpaces(missing, NOW);

    expect(existsSync(missing)).toBe(true);
  });

  test("makes a root that it creates readable only by its owner", async () => {
    const missing = join(root, "missing");

    await clearScratchSpaces(missing, NOW);

    expect(statSync(missing).mode & 0o777).toBe(0o700);
  });
});
