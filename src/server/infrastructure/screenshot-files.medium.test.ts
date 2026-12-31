import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pngOf } from "@/server/domain/screenshots.test-support";
import { createScreenshotFiles } from "@/server/infrastructure/screenshot-files";

const files = createScreenshotFiles();
const PNG = pngOf(1280, 800);
const NAME = "1-wide.png";
const LIST = JSON.stringify({ screens: [{ name: "設定" }, { name: "一覧" }] });

let root: string;
let folder: string;
let outside: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "screenshot-files-"));
  folder = join(root, "run-1", "screenshots");
  outside = join(root, "outside");
  mkdirSync(folder, { recursive: true });
  mkdirSync(outside);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// 画像のフォルダを、よその場所へのリンクに差し替える。
function replaceFolder() {
  rmSync(folder, { recursive: true });
  symlinkSync(outside, folder);
}

describe("prepare", () => {
  test("leaves an empty folder where there were old images", async () => {
    writeFileSync(join(folder, NAME), PNG);

    await files.prepare(folder);

    expect(readdirSync(folder)).toEqual([]);
  });

  test("replaces a link without touching what it points to", async () => {
    writeFileSync(join(outside, NAME), PNG);
    replaceFolder();

    await files.prepare(folder);

    expect([readdirSync(folder), readdirSync(outside)]).toEqual([[], [NAME]]);
  });

  test("fails when the folder of the run is gone", async () => {
    rmSync(join(root, "run-1"), { recursive: true });

    await expect(files.prepare(folder)).rejects.toThrow("ENOENT");
  });
});

describe("clear", () => {
  test("removes what an interrupted removal left next to the run", async () => {
    mkdirSync(join(root, "run-1.screenshots"));

    await files.clear(folder);

    expect(existsSync(join(root, "run-1.screenshots"))).toBe(false);
  });

  test("removes the folder, and does nothing when it is gone", async () => {
    writeFileSync(join(folder, NAME), PNG);

    await files.clear(folder);
    await files.clear(folder);

    expect(existsSync(folder)).toBe(false);
  });
});

describe("keepOnly", () => {
  test("removes everything that is not named", async () => {
    writeFileSync(join(folder, NAME), PNG);
    writeFileSync(join(folder, "1-narrow.png.partial"), "half");
    mkdirSync(join(folder, "inner", "deep"), { recursive: true });

    await files.keepOnly(folder, [NAME]);

    expect(readdirSync(folder)).toEqual([NAME]);
  });

  test("leaves nothing next to the folder of the run", async () => {
    mkdirSync(join(root, "run-1.screenshots"));
    writeFileSync(join(root, "run-1.screenshots", "old"), "");
    writeFileSync(join(folder, NAME), PNG);

    await files.keepOnly(folder, [NAME]);

    expect([readdirSync(root).toSorted(), readdirSync(folder)]).toEqual([
      ["outside", "run-1"],
      [NAME],
    ]);
  });

  test("puts the images back and removes the rest when a folder cannot be removed", async () => {
    const stuck = join(folder, "a-stuck");
    writeFileSync(join(folder, NAME), PNG);
    writeFileSync(join(folder, "z-other"), "");
    mkdirSync(stuck);
    writeFileSync(join(stuck, "file"), "");
    chmodSync(stuck, 0o500);

    const keeping = files.keepOnly(folder, [NAME]);

    await expect(keeping).rejects.toThrow("Could not remove 1 of the files");
    chmodSync(stuck, 0o700);
    expect([
      readdirSync(root).toSorted(),
      readdirSync(folder).toSorted(),
    ]).toEqual([
      ["outside", "run-1"],
      [NAME, "a-stuck"],
    ]);
  });

  test("puts the images back when the folder cannot be listed", async () => {
    writeFileSync(join(folder, NAME), PNG);
    chmodSync(folder, 0o300);

    const keeping = files.keepOnly(folder, [NAME]);

    await expect(keeping).rejects.toThrow("EACCES");
    chmodSync(folder, 0o700);
    expect(readdirSync(folder)).toEqual([NAME]);
  });

  test("removes only the link when the folder became one", async () => {
    writeFileSync(join(outside, "other"), "keep");
    replaceFolder();

    await files.keepOnly(folder, [NAME]);

    expect([existsSync(folder), readdirSync(outside)]).toEqual([
      false,
      ["other"],
    ]);
  });
});

// ファイルの操作を試し、挙げたコードの失敗なら undefined を返す。ほかの失敗は、そのまま投げる。
function attempt<T>(code: "ENOENT" | "EEXIST", run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === code) {
      return undefined;
    }
    throw error;
  }
}

// 消す処理と並んで動くので、フォルダは、どの操作の間にも、移るか、戻るか、作り直される。
// 有無を先に確かめず、操作の失敗で知り、リンクを置けるまで繰り返す。
function replaceMovingFolder() {
  for (let count = 0; ; count += 1) {
    attempt("ENOENT", () => renameSync(folder, `${folder}-old-${count}`));
    const linked = attempt("EEXIST", () => {
      symlinkSync(outside, folder);
      return true;
    });
    if (linked) return;
  }
}

// 消す途中で、残ったコマンドが、フォルダをよその場所へのリンクに差し替える場面。
describe("when the folder becomes a link while files are being removed", () => {
  const OTHERS = Array.from({ length: 300 }, (_, index) => `other-${index}`);

  test.each([
    ["keepOnly", 0],
    ["keepOnly", 1],
    ["keepOnly", 100],
    ["prepare", 0],
    ["prepare", 1],
    ["clear", 0],
    ["clear", 1],
  ] as const)(
    "%s leaves the files outside, when replaced after %d are gone",
    async (method, gone) => {
      for (const name of OTHERS) {
        writeFileSync(join(folder, name), "");
        writeFileSync(join(outside, name), "keep");
      }

      const removing = files[method](folder, [NAME]).catch(() => {});
      // フォルダがなければ、もう移されたか消されたので、待たずに差し替える。
      const left = () =>
        attempt("ENOENT", () => readdirSync(folder).length) ?? 0;
      while (left() > OTHERS.length - gone) await Bun.sleep(0);
      replaceMovingFolder();
      await removing;

      expect(readdirSync(outside).toSorted()).toEqual(OTHERS.toSorted());
    },
  );
});

describe("readNames", () => {
  test("returns the names in the order of the list", async () => {
    writeFileSync(join(folder, "screens.json"), LIST);

    expect(await files.readNames(folder)).toEqual(["設定", "一覧"]);
  });

  // 上限(64 KiB)ちょうどと、1バイト多いもの。
  test.each([
    [64 * 1024, ["設定", "一覧"]],
    [64 * 1024 + 1, undefined],
  ])("reads a list of %d bytes as %p", async (bytes, names) => {
    const padding = " ".repeat(bytes - Buffer.byteLength(LIST));
    writeFileSync(join(folder, "screens.json"), LIST + padding);

    expect(await files.readNames(folder)).toEqual(names);
  });

  test.each([
    ["is missing", undefined],
    ["is not JSON", "{"],
    ["has another shape", '{"screens":["設定"]}'],
  ])("returns undefined when the list %s", async (_case, text) => {
    if (text !== undefined) writeFileSync(join(folder, "screens.json"), text);

    expect(await files.readNames(folder)).toBeUndefined();
  });
});

describe("readImage", () => {
  test("returns the image as it is", async () => {
    writeFileSync(join(folder, NAME), PNG);

    expect(await files.readImage(folder, NAME)).toEqual(PNG);
  });

  test("returns the image when the folder of the runs is reached through a link", async () => {
    writeFileSync(join(folder, NAME), PNG);
    symlinkSync(root, join(outside, "runs"));

    expect(
      await files.readImage(
        join(outside, "runs", "run-1", "screenshots"),
        NAME,
      ),
    ).toEqual(PNG);
  });

  test.each([
    ["nothing is there", () => {}],
    ["a folder is there", () => mkdirSync(join(folder, NAME))],
    [
      "a named pipe that nobody writes to is there",
      () => {
        Bun.spawnSync(["mkfifo", join(folder, NAME)]);
      },
    ],
    [
      "a cut image is there",
      () => writeFileSync(join(folder, NAME), PNG.subarray(0, -1)),
    ],
    [
      "a page is there",
      () => writeFileSync(join(folder, NAME), "<script>".repeat(20)),
    ],
    [
      "an image over the limit of the size is there",
      () => writeFileSync(join(folder, NAME), pngOf(1, 1, 4 * 1024 * 1024 + 1)),
    ],
    [
      "the image is a link",
      () => {
        writeFileSync(join(outside, NAME), PNG);
        symlinkSync(join(outside, NAME), join(folder, NAME));
      },
    ],
    [
      "the folder is a link",
      () => {
        writeFileSync(join(outside, NAME), PNG);
        replaceFolder();
      },
    ],
    [
      "the folder is a link to the images of another run",
      () => {
        const other = join(root, "run-2");
        mkdirSync(other);
        renameSync(folder, join(other, "screenshots"));
        writeFileSync(join(other, "screenshots", NAME), PNG);
        symlinkSync(join(other, "screenshots"), folder);
      },
    ],
  ])("returns undefined when %s", async (_case, arrange) => {
    arrange();

    expect(await files.readImage(folder, NAME)).toBeUndefined();
  });
});
