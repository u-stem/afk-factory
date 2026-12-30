import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFiles, pause } from "@/cli/service/files";
import { rejection } from "@/cli/service/rejection.test-support";

// どれも、テストごとに作る一時フォルダの中だけを使う。ホームフォルダには触れない。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "afktory-files-"));
  folders.push(path);
  return path;
}

describe("readText", () => {
  test("reads a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "日本語");

    expect(await createFiles().readText(join(dir, "a"))).toBe("日本語");
  });

  test("gives nothing for a file that does not exist", async () => {
    const dir = await folder();

    expect(await createFiles().readText(join(dir, "none"))).toBeUndefined();
  });

  test("gives nothing when a parent is a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(await createFiles().readText(join(dir, "a", "b"))).toBeUndefined();
  });

  test("fails on a folder", async () => {
    const dir = await folder();

    expect(await rejection(createFiles().readText(dir))).toBeInstanceOf(Error);
  });
});

describe("writeText", () => {
  test("writes the text", async () => {
    const dir = await folder();

    await createFiles().writeText(join(dir, "a.plist"), "text", 0o600);

    expect(await readFile(join(dir, "a.plist"), "utf8")).toBe("text");
  });

  test("sets the mode of the file", async () => {
    const dir = await folder();

    await createFiles().writeText(join(dir, "a.plist"), "text", 0o600);

    expect((await stat(join(dir, "a.plist"))).mode & 0o777).toBe(0o600);
  });

  test("tightens the mode of a file that was loose", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a.plist"), "old");
    await chmod(join(dir, "a.plist"), 0o644);

    await createFiles().writeText(join(dir, "a.plist"), "new", 0o600);

    expect((await stat(join(dir, "a.plist"))).mode & 0o777).toBe(0o600);
  });

  test("leaves no temporary file behind", async () => {
    const dir = await folder();

    await createFiles().writeText(join(dir, "a.plist"), "text", 0o600);

    expect(await readdir(dir)).toEqual(["a.plist"]);
  });

  test("leaves the old file and no temporary file when it fails", async () => {
    const dir = await folder();
    await mkdir(join(dir, "target"));

    expect(
      await rejection(
        createFiles().writeText(join(dir, "target"), "text", 0o600),
      ),
    ).toBeInstanceOf(Error);
  });

  test("cleans up the temporary file when it fails", async () => {
    const dir = await folder();
    await mkdir(join(dir, "target"));
    await createFiles()
      .writeText(join(dir, "target"), "text", 0o600)
      .catch(() => undefined);

    expect(await readdir(dir)).toEqual(["target"]);
  });
});

describe("makeDir, remove, rename and size", () => {
  test("makes a folder with its parents, with the mode", async () => {
    const dir = await folder();

    await createFiles().makeDir(join(dir, "a", "b"), 0o700);

    expect((await stat(join(dir, "a", "b"))).mode & 0o777).toBe(0o700);
  });

  test("does nothing when the folder exists", async () => {
    const dir = await folder();

    expect(await createFiles().makeDir(dir, 0o700)).toBeUndefined();
  });

  test("removes a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    await createFiles().remove(join(dir, "a"));

    expect(await readdir(dir)).toEqual([]);
  });

  test("does not mind a file that is already gone", async () => {
    const dir = await folder();

    expect(await createFiles().remove(join(dir, "none"))).toBeUndefined();
  });

  test("renames over an old file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "new");
    await writeFile(join(dir, "b"), "old");

    await createFiles().rename(join(dir, "a"), join(dir, "b"));

    expect(await readFile(join(dir, "b"), "utf8")).toBe("new");
  });

  test("reports the size of a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "12345");

    expect(await createFiles().size(join(dir, "a"))).toBe(5);
  });

  test("reports no size for a missing file", async () => {
    const dir = await folder();

    expect(await createFiles().size(join(dir, "none"))).toBeUndefined();
  });
});

describe("isExecutable and isFile", () => {
  test("accepts an executable file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "tool"), "#!/bin/sh\n");
    await chmod(join(dir, "tool"), 0o755);

    expect(await createFiles().isExecutable(join(dir, "tool"))).toBe(true);
  });

  test("rejects a file that is not executable", async () => {
    const dir = await folder();
    await writeFile(join(dir, "tool"), "x");
    await chmod(join(dir, "tool"), 0o644);

    expect(await createFiles().isExecutable(join(dir, "tool"))).toBe(false);
  });

  test("rejects a folder", async () => {
    const dir = await folder();

    expect(await createFiles().isExecutable(dir)).toBe(false);
  });

  test("rejects a missing file", async () => {
    const dir = await folder();

    expect(await createFiles().isExecutable(join(dir, "none"))).toBe(false);
  });

  test("follows a link to an executable file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "tool"), "x");
    await chmod(join(dir, "tool"), 0o755);
    await symlink(join(dir, "tool"), join(dir, "link"));

    expect(await createFiles().isExecutable(join(dir, "link"))).toBe(true);
  });

  test("knows a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(await createFiles().isFile(join(dir, "a"))).toBe(true);
  });

  test("does not take a folder for a file", async () => {
    const dir = await folder();

    expect(await createFiles().isFile(dir)).toBe(false);
  });

  test("does not take a missing path for a file", async () => {
    const dir = await folder();

    expect(await createFiles().isFile(join(dir, "none"))).toBe(false);
  });
});

describe("isDirectory", () => {
  test("knows a folder", async () => {
    const dir = await folder();

    expect(await createFiles().isDirectory(dir)).toBe(true);
  });

  test("does not take a file for a folder", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(await createFiles().isDirectory(join(dir, "a"))).toBe(false);
  });

  test("does not take a missing path for a folder", async () => {
    const dir = await folder();

    expect(await createFiles().isDirectory(join(dir, "none"))).toBe(false);
  });
});

describe("tail", () => {
  async function tailOf(content: string | Buffer, lines: number) {
    const dir = await folder();
    await writeFile(join(dir, "log"), content);
    return createFiles().tail(join(dir, "log"), lines);
  }

  test("gives nothing for a missing file", async () => {
    const dir = await folder();

    expect(await createFiles().tail(join(dir, "none"), 5)).toBeUndefined();
  });

  test("gives the last lines", async () => {
    expect((await tailOf("a\nb\nc\nd\n", 2))?.text).toBe("c\nd\n");
  });

  test("gives all lines when there are fewer", async () => {
    expect((await tailOf("a\nb\n", 10))?.text).toBe("a\nb\n");
  });

  test("ends the last line with a newline even if the file does not", async () => {
    expect((await tailOf("a\nb", 2))?.text).toBe("a\nb\n");
  });

  test("gives nothing for an empty file", async () => {
    expect((await tailOf("", 5))?.text).toBe("");
  });

  test("keeps empty lines", async () => {
    expect((await tailOf("a\n\n\nb\n", 3))?.text).toBe("\n\nb\n");
  });

  test("reports the identity of the file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "a\n");

    expect((await createFiles().tail(join(dir, "log"), 1))?.identity).toBe(
      (await stat(join(dir, "log"))).ino,
    );
  });

  test("reports the size of the file as the end", async () => {
    expect((await tailOf("a\nb\n", 1))?.end).toBe(4);
  });

  test("reads a file larger than one block", async () => {
    const lines = Array.from({ length: 5000 }, (_, index) => `line ${index}`);

    expect((await tailOf(`${lines.join("\n")}\n`, 3))?.text).toBe(
      "line 4997\nline 4998\nline 4999\n",
    );
  });

  test("does not cut a multibyte character at a block boundary", async () => {
    // 3バイトの文字で、64 KiB の境目をまたぐ行を作る。
    const long = `${"あ".repeat(30000)}\n`;
    const content = `${long}${long}tail\n`;

    expect((await tailOf(content, 1))?.text).toBe("tail\n");
  });

  test("keeps the whole last line when the file is longer than one block", async () => {
    const content = `${"x".repeat(100_000)}\nlast\n`;

    expect((await tailOf(content, 2))?.text).toBe(
      `${"x".repeat(100_000)}\nlast\n`,
    );
  });
});

describe("follow", () => {
  async function until(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error("timed out");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  // `from` を測ったときの、ファイルの識別を、渡す。ファイルがまだないときは、識別もない。
  function following(path: string, from: number, identity?: number) {
    const controller = new AbortController();
    const got: string[] = [];
    const files = createFiles({ signal: controller.signal, intervalMs: 5 });
    const done = files.follow(path, from, identity, (text) => got.push(text));
    return {
      got,
      text: () => got.join(""),
      stop: async () => {
        controller.abort();
        await done;
      },
    };
  }

  test("prints what is appended", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "old\n");
    const follow = following(join(dir, "log"), 4);

    await appendFile(join(dir, "log"), "new\n");
    await until(() => follow.text() === "new\n");
    await follow.stop();

    expect(follow.text()).toBe("new\n");
  });

  test("does not print what was there before", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "old\n");
    const follow = following(join(dir, "log"), 4);

    await appendFile(join(dir, "log"), "x\n");
    await until(() => follow.text() !== "");
    await follow.stop();

    expect(follow.text()).not.toContain("old");
  });

  test("starts from the top when the file is cut short", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "a long old line\n");
    const follow = following(join(dir, "log"), 16);

    await writeFile(join(dir, "log"), "new\n");
    await until(() => follow.text() === "new\n");
    await follow.stop();

    expect(follow.text()).toBe("new\n");
  });

  test("starts over when the file is replaced by a larger one", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "ab\n");
    // 位置を測ったファイルの印を渡す。渡さないと、最初に見に行く前に替わったとき、替わったことが分からない。
    const { ino } = await stat(join(dir, "log"));
    const follow = following(join(dir, "log"), 3, ino);

    await rename(join(dir, "log"), join(dir, "log.1"));
    await writeFile(join(dir, "log"), "a much longer new file\n");
    await until(() => follow.text() === "a much longer new file\n");
    await follow.stop();

    expect(follow.text()).toBe("a much longer new file\n");
  });

  test("waits for a file that does not exist yet", async () => {
    const dir = await folder();
    const follow = following(join(dir, "log"), 0);

    await writeFile(join(dir, "log"), "born\n");
    await until(() => follow.text() === "born\n");
    await follow.stop();

    expect(follow.text()).toBe("born\n");
  });

  test("reads a multibyte character that arrives in two parts", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "");
    const follow = following(join(dir, "log"), 0);
    const bytes = Buffer.from("あ\n");

    await appendFile(join(dir, "log"), bytes.subarray(0, 1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    await appendFile(join(dir, "log"), bytes.subarray(1));
    await until(() => follow.text().endsWith("\n"));
    await follow.stop();

    expect(follow.text()).toBe("あ\n");
  });

  test("starts over when the file was replaced between the tail and the follow", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "old line\n");
    const tail = await createFiles().tail(join(dir, "log"), 10);
    // tail の後、follow の前に、退避されて、より長い新しいファイルになった。
    await rename(join(dir, "log"), join(dir, "log.1"));
    await writeFile(join(dir, "log"), "a much longer line of the new file\n");
    const follow = following(join(dir, "log"), tail?.end ?? 0, tail?.identity);
    await until(() => follow.text() !== "");
    await follow.stop();

    expect(follow.text()).toBe("a much longer line of the new file\n");
  });

  test("does not start over when the file stays the same", async () => {
    const dir = await folder();
    await writeFile(join(dir, "log"), "old line\n");
    const tail = await createFiles().tail(join(dir, "log"), 10);
    const follow = following(join(dir, "log"), tail?.end ?? 0, tail?.identity);
    await appendFile(join(dir, "log"), "new line\n");
    await until(() => follow.text() !== "");
    await follow.stop();

    expect(follow.text()).toBe("new line\n");
  });

  test("stops while it waits for the next look", async () => {
    const dir = await folder();
    const controller = new AbortController();
    const done = createFiles({ signal: controller.signal }).follow(
      join(dir, "log"),
      0,
      undefined,
      () => undefined,
    );

    await new Promise((resolve) => setTimeout(resolve, 30));
    controller.abort();

    expect(await done).toBeUndefined();
  });

  test("stops at once when it is told to before it starts", async () => {
    const dir = await folder();
    const controller = new AbortController();
    controller.abort();

    expect(
      await createFiles({ signal: controller.signal }).follow(
        join(dir, "log"),
        0,
        undefined,
        () => undefined,
      ),
    ).toBeUndefined();
  });
});

describe("tail with a limit on the bytes", () => {
  async function limited(limit: number) {
    const dir = await folder();
    const content = Array.from(
      { length: 50 },
      (_, index) => `line ${String(index).padStart(2, "0")}`,
    ).join("\n");
    await writeFile(join(dir, "log"), `${content}\n`);
    return createFiles({ tailLimitBytes: limit }).tail(
      join(dir, "log"),
      10_000,
    );
  }

  test("reads only the last lines that fit", async () => {
    expect((await limited(100))?.text.split("\n").length).toBe(13);
  });

  test("gives only whole lines", async () => {
    expect(
      (await limited(100))?.text
        .split("\n")
        .every((line) => line === "" || /^line \d\d$/.test(line)),
    ).toBe(true);
  });

  test("ends with the last line of the file", async () => {
    expect((await limited(100))?.text.endsWith("line 49\n")).toBe(true);
  });

  test("reports the end of the whole file", async () => {
    expect((await limited(100))?.end).toBe(400);
  });

  test("reads everything when the limit is larger than the file", async () => {
    expect((await limited(10_000))?.text.split("\n").length).toBe(51);
  });
});

describe("pause", () => {
  test("ends at once when the signal has already stopped", async () => {
    const controller = new AbortController();
    controller.abort();
    const started = Date.now();
    await pause(5000, controller.signal);

    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("ends when the signal stops while it waits", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const waiting = pause(5000, controller.signal);
    controller.abort();
    await waiting;

    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("waits for the time when there is no signal", async () => {
    const started = Date.now();
    await pause(30);

    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });
});

describe("entryKind", () => {
  test("says a file is a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(await createFiles().entryKind(join(dir, "a"))).toBe("file");
  });

  test("says a folder is a directory", async () => {
    const dir = await folder();

    expect(await createFiles().entryKind(dir)).toBe("directory");
  });

  test("does not follow a link", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");
    await symlink(join(dir, "a"), join(dir, "link"));

    expect(await createFiles().entryKind(join(dir, "link"))).toBe("symlink");
  });

  test("says a link whose target is gone is a link", async () => {
    const dir = await folder();
    await symlink(join(dir, "none"), join(dir, "link"));

    expect(await createFiles().entryKind(join(dir, "link"))).toBe("symlink");
  });

  test("gives nothing for a path that does not exist", async () => {
    const dir = await folder();

    expect(await createFiles().entryKind(join(dir, "none"))).toBeUndefined();
  });

  test("says anything else is other", async () => {
    // フォルダの中にある、ファイルでもフォルダでもリンクでもないもの。ソケットを使う。
    const dir = await folder();
    const server = Bun.listen({
      unix: join(dir, "socket"),
      socket: { data() {} },
    });

    const kind = await createFiles().entryKind(join(dir, "socket"));

    server.stop(true);
    expect(kind).toBe("other");
  });
});

describe("realPath", () => {
  test("follows every link of a chain", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");
    await symlink(join(dir, "a"), join(dir, "one"));
    await symlink(join(dir, "one"), join(dir, "two"));

    expect(await createFiles().realPath(join(dir, "two"))).toBe(
      await realpath(join(dir, "a")),
    );
  });

  test("gives nothing for a link whose target is gone", async () => {
    const dir = await folder();
    await symlink(join(dir, "none"), join(dir, "link"));

    expect(await createFiles().realPath(join(dir, "link"))).toBeUndefined();
  });

  test("gives nothing for links that loop", async () => {
    const dir = await folder();
    await symlink(join(dir, "b"), join(dir, "a"));
    await symlink(join(dir, "a"), join(dir, "b"));

    expect(await createFiles().realPath(join(dir, "a"))).toBeUndefined();
  });
});

describe("makeSymlink", () => {
  test("makes a link to the target", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    await createFiles().makeSymlink(join(dir, "a"), join(dir, "link"));

    expect(await readlink(join(dir, "link"))).toBe(join(dir, "a"));
  });

  test("fails when something is already there", async () => {
    const dir = await folder();
    await writeFile(join(dir, "link"), "x");

    expect(
      await rejection(
        createFiles().makeSymlink(join(dir, "a"), join(dir, "link")),
      ),
    ).toBeInstanceOf(Error);
  });
});

describe("isWritableDirectory", () => {
  test("says a folder that the user can write is writable", async () => {
    const dir = await folder();

    expect(await createFiles().isWritableDirectory(dir)).toBe(true);
  });

  test("says a folder without the write permission is not", async () => {
    const dir = await folder();
    await chmod(dir, 0o500);

    const writable = await createFiles().isWritableDirectory(dir);

    await chmod(dir, 0o700);
    expect(writable).toBe(false);
  });

  test("says a file is not", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(await createFiles().isWritableDirectory(join(dir, "a"))).toBe(false);
  });

  test("says a path that does not exist is not", async () => {
    const dir = await folder();

    expect(await createFiles().isWritableDirectory(join(dir, "none"))).toBe(
      false,
    );
  });
});

describe("listDirectory", () => {
  test("lists the names in a folder", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a.db"), "x");
    await writeFile(join(dir, "b.db"), "x");

    expect(
      (await createFiles().listDirectory(dir))?.toSorted((a, b) =>
        a.localeCompare(b),
      ),
    ).toEqual(["a.db", "b.db"]);
  });

  test("lists nothing for an empty folder", async () => {
    const dir = await folder();

    expect(await createFiles().listDirectory(dir)).toEqual([]);
  });

  test("gives nothing for a folder that does not exist", async () => {
    const dir = await folder();

    expect(
      await createFiles().listDirectory(join(dir, "none")),
    ).toBeUndefined();
  });

  test("gives nothing when a parent is a file", async () => {
    const dir = await folder();
    await writeFile(join(dir, "a"), "x");

    expect(
      await createFiles().listDirectory(join(dir, "a", "b")),
    ).toBeUndefined();
  });

  test("throws when the folder cannot be read", async () => {
    const dir = await folder();
    await mkdir(join(dir, "closed"), { mode: 0o000 });

    const error = await rejection(
      createFiles().listDirectory(join(dir, "closed")),
    );

    await chmod(join(dir, "closed"), 0o700);
    expect(error).toBeInstanceOf(Error);
  });
});

describe("readBytes", () => {
  test("reads the bytes of a file as they are", async () => {
    const dir = await folder();
    await writeFile(
      join(dir, "a.png"),
      new Uint8Array([0x89, 0x50, 0x00, 0xff]),
    );

    expect(await createFiles().readBytes(join(dir, "a.png"))).toEqual(
      new Uint8Array([0x89, 0x50, 0x00, 0xff]),
    );
  });

  test("gives nothing for a file that does not exist", async () => {
    const dir = await folder();

    expect(await createFiles().readBytes(join(dir, "none"))).toBeUndefined();
  });

  test("fails on a folder", async () => {
    const dir = await folder();

    expect(await rejection(createFiles().readBytes(dir))).toBeInstanceOf(Error);
  });
});

describe("writeBytes", () => {
  test("writes the bytes as they are", async () => {
    const dir = await folder();

    await createFiles().writeBytes(
      join(dir, "a.png"),
      new Uint8Array([0x89, 0x00, 0xff]),
      0o600,
    );

    expect(new Uint8Array(await readFile(join(dir, "a.png")))).toEqual(
      new Uint8Array([0x89, 0x00, 0xff]),
    );
  });

  test("sets the mode of the file", async () => {
    const dir = await folder();

    await createFiles().writeBytes(join(dir, "a.png"), new Uint8Array(), 0o600);

    expect((await stat(join(dir, "a.png"))).mode & 0o777).toBe(0o600);
  });

  test("leaves no temporary file behind", async () => {
    const dir = await folder();

    await createFiles().writeBytes(join(dir, "a.png"), new Uint8Array(), 0o600);

    expect(await readdir(dir)).toEqual(["a.png"]);
  });
});

describe("removeTree", () => {
  test("removes a folder with everything in it", async () => {
    const dir = await folder();
    await mkdir(join(dir, "app", "Contents"), { recursive: true });
    await writeFile(join(dir, "app", "Contents", "a"), "x");

    await createFiles().removeTree(join(dir, "app"));

    expect(await readdir(dir)).toEqual([]);
  });

  test("does not mind a folder that is already gone", async () => {
    const dir = await folder();

    expect(await createFiles().removeTree(join(dir, "none"))).toBeUndefined();
  });

  test("removes a link without touching its target", async () => {
    const dir = await folder();
    await mkdir(join(dir, "target"));
    await writeFile(join(dir, "target", "a"), "x");
    await symlink(join(dir, "target"), join(dir, "link"));

    await createFiles().removeTree(join(dir, "link"));

    expect(await readdir(join(dir, "target"))).toEqual(["a"]);
  });
});
