import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { editInEditor, keepText, QUICK_RETURN_MS } from "@/cli/editor";

// 本物のエディタは動かさない。偽のエディタ(シェルのスクリプト)が、渡された引数と、ファイルの中身と、許可を記録し、決めた中身を書く。
let root = "";
let scripts = "";
let record = "";

// 偽のエディタを作り、そのコマンドを返す。置き場の名前には空白を入れて、引用符で書く道を通す。
async function editor(name: string, body: string): Promise<string> {
  const path = join(scripts, name);
  placeFakeCommand(path, body);
  return `'${path}'`;
}

// 渡されたファイルのパスと、そのとき読めた中身と許可を、記録のファイルに書く。
const RECORD = `
file=$1
{
  printf '%s\\n' "$file"
  ls -l "$file" | cut -c1-10
  ls -ld "$(dirname "$file")" | cut -c1-10
  cat "$file"
} > '__RECORD__'
`;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afktory-editor-"));
  scripts = join(root, "fake editors");
  await mkdir(scripts);
  record = join(root, "record");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const recordBody = () => RECORD.replace("__RECORD__", record);

describe("keepText", () => {
  // `editInEditor` のテストが、置き場にフォルダが残らないことを見るので、別のフォルダに書く。
  const parent = () => mkdtemp(join(root, "kept-"));

  test("writes the text into a file ending in .md", async () => {
    const path = (await keepText("書いた文", await parent())) ?? "";

    expect([path.endsWith(".md"), await readFile(path, "utf8")]).toEqual([
      true,
      "書いた文",
    ]);
  });

  test("makes the file and its folder readable by the user alone", async () => {
    const path = (await keepText("x", await parent())) ?? "";

    const modes = await Promise.all(
      [path, dirname(path)].map(
        async (each) => (await stat(each)).mode & 0o777,
      ),
    );
    expect(modes).toEqual([0o600, 0o700]);
  });

  test("returns undefined when it cannot write", async () => {
    expect(await keepText("x", join(root, "missing"))).toBeUndefined();
  });
});

describe("editInEditor", () => {
  test("returns what the editor saved", async () => {
    const command = await editor("write", `printf 'new text\\n' > "$1"`);

    const outcome = await editInEditor("old", 1000, { EDITOR: command });

    expect(outcome).toEqual({ kind: "ok", text: "new text\n" });
  });

  test("shows the editor the current text in a file ending in .md", async () => {
    const command = await editor("look", recordBody());

    await editInEditor("current text", 1000, { EDITOR: command });

    const [file, , , ...text] = (await readFile(record, "utf8")).split("\n");
    expect([file?.endsWith(".md"), text.join("\n")]).toEqual([
      true,
      "current text",
    ]);
  });

  test("makes the file readable by the user alone", async () => {
    const command = await editor("look-mode", recordBody());

    await editInEditor("x", 1000, { EDITOR: command });

    const [, fileMode, directoryMode] = (await readFile(record, "utf8")).split(
      "\n",
    );
    expect([fileMode, directoryMode]).toEqual(["-rw-------", "drwx------"]);
  });

  test("removes the file and its folder after the editor closes", async () => {
    const command = await editor("look-gone", recordBody());
    await editInEditor("x", 1000, { EDITOR: command });
    const [file] = (await readFile(record, "utf8")).split("\n");

    const gone = await stat(dirname(file ?? "")).then(
      () => false,
      () => true,
    );

    expect(gone).toBe(true);
  });

  test("removes the file and its folder when the editor fails", async () => {
    const command = await editor("look-fail", `${recordBody()}\nexit 3`);
    await editInEditor("x", 1000, { EDITOR: command });
    const [file] = (await readFile(record, "utf8")).split("\n");

    const gone = await stat(dirname(file ?? "")).then(
      () => false,
      () => true,
    );

    expect(gone).toBe(true);
  });

  test("gives the options of the command before the file", async () => {
    const command = await editor("args", `printf '%s|' "$@" > '${record}'`);

    await editInEditor("x", 1000, { EDITOR: `${command} --wait "two words"` });

    const [wait, words, file] = (await readFile(record, "utf8")).split("|");
    expect([wait, words, file?.endsWith("description.md")]).toEqual([
      "--wait",
      "two words",
      true,
    ]);
  });

  test("does not run a shell on the command", async () => {
    const command = await editor("noshell", `printf '%s|' "$@" > '${record}'`);
    const marker = join(root, "marker");

    await editInEditor("x", 1000, {
      EDITOR: `${command} '$(touch ${marker})' ; touch ${marker}`,
    });

    const made = await stat(marker).then(
      () => true,
      () => false,
    );
    expect(made).toBe(false);
  });

  test("uses VISUAL before EDITOR", async () => {
    const visual = await editor("visual", `printf 'visual' > "$1"`);
    const other = await editor("other", `printf 'other' > "$1"`);

    const outcome = await editInEditor("x", 1000, {
      VISUAL: visual,
      EDITOR: other,
    });

    expect(outcome).toEqual({ kind: "ok", text: "visual" });
  });

  test("returns the exit code of an editor that fails", async () => {
    const command = await editor("fail", "exit 3");

    const outcome = await editInEditor("x", 1000, { EDITOR: command });

    expect(outcome).toEqual({
      kind: "failed",
      command: join(scripts, "fail"),
      exitCode: 3,
    });
  });

  test("reports a command that does not exist", async () => {
    const outcome = await editInEditor("x", 1000, {
      EDITOR: "afktory-no-such-editor",
      PATH: root,
    });

    expect(outcome).toEqual({
      kind: "not_found",
      command: "afktory-no-such-editor",
    });
  });

  test("keeps text larger than the limit in its file", async () => {
    const command = await editor("big", `printf '12345678901' > "$1"`);

    const outcome = await editInEditor("x", 10, { EDITOR: command });

    if (outcome.kind !== "too_large") throw new Error(outcome.kind);
    const kept = await Bun.file(outcome.path).text();
    await rm(dirname(outcome.path), { recursive: true });
    expect(kept).toBe("12345678901");
  });

  test("reports a file that the editor removed", async () => {
    const command = await editor("remove", `rm "$1"`);

    const outcome = await editInEditor("x", 1000, { EDITOR: command });

    expect(outcome).toEqual({ kind: "unreadable" });
  });

  test("reports a command that cannot be read without starting anything", async () => {
    const outcome = await editInEditor("x", 1000, { EDITOR: "vi 'x" });

    expect(outcome).toEqual({ kind: "invalid_command", variable: "EDITOR" });
  });
});

// 時計を決めた値で進める。1回呼ぶごとに、`step` ミリ秒進む。
function clock(step: number) {
  let now = 0;
  return () => {
    now += step;
    return now;
  };
}

// プロセスを終えずに、終えようとした終了コードを記録する。終えようとした時点で、一時フォルダが残っていたかも、記録する。
function recordedExit(directory: () => string | undefined) {
  const exits: { readonly code: number; readonly folderLeft: boolean }[] = [];
  return {
    exits,
    exit: (code: number) => {
      const folder = directory();
      exits.push({
        code,
        folderLeft: folder !== undefined && existsSync(folder),
      });
    },
  };
}

describe("editInEditor for an editor that returns at once", () => {
  test("says so when the editor ends well within the time and leaves the file as it was", async () => {
    const command = await editor("quick", "exit 0");

    const outcome = await editInEditor(
      "same",
      1000,
      { EDITOR: command },
      { now: clock(QUICK_RETURN_MS - 1), exit: () => {} },
    );

    expect(outcome).toEqual({
      kind: "returned_early",
      command: join(scripts, "quick"),
    });
  });

  test("returns the text when the editor takes as long as the limit", async () => {
    const command = await editor("slow-same", "exit 0");

    const outcome = await editInEditor(
      "same",
      1000,
      { EDITOR: command },
      { now: clock(QUICK_RETURN_MS), exit: () => {} },
    );

    expect(outcome).toEqual({ kind: "ok", text: "same" });
  });

  test("keeps a byte order mark at the start of the text the editor left as it was", async () => {
    const command = await editor("slow-bom", "exit 0");

    const outcome = await editInEditor(
      "\ufeffsame",
      1000,
      { EDITOR: command },
      { now: clock(QUICK_RETURN_MS), exit: () => {} },
    );

    expect(outcome).toEqual({ kind: "ok", text: "\ufeffsame" });
  });

  test("returns the text when the editor ends at once but changed the file", async () => {
    const command = await editor("quick-write", `printf 'other' > "$1"`);

    const outcome = await editInEditor(
      "same",
      1000,
      { EDITOR: command },
      { now: clock(1), exit: () => {} },
    );

    expect(outcome).toEqual({ kind: "ok", text: "other" });
  });

  test("reports the exit code of an editor that fails at once", async () => {
    const command = await editor("quick-fail", "exit 2");

    const outcome = await editInEditor(
      "same",
      1000,
      { EDITOR: command },
      { now: clock(1), exit: () => {} },
    );

    expect(outcome).toEqual({
      kind: "failed",
      command: join(scripts, "quick-fail"),
      exitCode: 2,
    });
  });
});

describe("editInEditor and the signals", () => {
  test.each(["INT", "QUIT"])(
    "keeps going when it gets SIG%s while the editor runs",
    async (name) => {
      const command = await editor(
        `sig-${name}`,
        `kill -${name} $PPID; sleep 0.2; printf 'saved' > "$1"`,
      );

      const outcome = await editInEditor("x", 1000, { EDITOR: command });

      expect(outcome).toEqual({ kind: "ok", text: "saved" });
    },
  );

  test.each([
    ["TERM", 143],
    ["HUP", 129],
  ])(
    "removes the folder and exits with 128 plus the number on SIG%s",
    async (name, code) => {
      let folder: string | undefined;
      const command = await editor(
        `term-${name}`,
        // エディタが自分で終わっても、同じ結果になる。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
        `dirname "$1" > '${record}'; kill -${name} $PPID; exec sleep 60`,
      );
      const { exits, exit } = recordedExit(() => folder);
      const pending = editInEditor(
        "x",
        1000,
        { EDITOR: command },
        { now: clock(1), exit },
      );
      // 偽のエディタが、一時フォルダの場所を書くのを待つ。
      for (let waited = 0; waited < 100 && folder === undefined; waited += 1) {
        await Bun.sleep(20);
        folder =
          (
            await Bun.file(record)
              .text()
              .catch(() => "")
          ).trim() || undefined;
      }
      await pending;

      expect(exits).toEqual([{ code, folderLeft: false }]);
    },
  );

  test("stops the editor with the signal that it got", async () => {
    const command = await editor(
      "term-child",
      `kill -TERM $PPID; exec sleep 5`,
    );

    const outcome = await editInEditor(
      "x",
      1000,
      { EDITOR: command },
      { now: clock(1), exit: () => {} },
    );

    expect(outcome).toEqual({
      kind: "failed",
      command: join(scripts, "term-child"),
      exitCode: 143,
    });
  });

  test.each(["SIGINT", "SIGQUIT", "SIGTERM", "SIGHUP"] as const)(
    "leaves no listener for %s behind",
    async (signal) => {
      const before = process.listenerCount(signal);
      const command = await editor(`after-${signal}`, "exit 0");

      await editInEditor("x", 1000, { EDITOR: command });

      expect(process.listenerCount(signal)).toBe(before);
    },
  );
});

describe("editInEditor in a process of its own", () => {
  test("exits with 143 and leaves no folder when it is terminated", async () => {
    const command = await editor("own-term", `kill -TERM $PPID; exec sleep 5`);
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { editInEditor } from "@/cli/editor"; await editInEditor("x", 1000, { EDITOR: ${JSON.stringify(command)}, TMPDIR: ${JSON.stringify(root)} });`,
      ],
      {
        cwd: join(import.meta.dir, "..", ".."),
        env: { PATH: process.env["PATH"] ?? "", TMPDIR: root },
        stdout: "ignore",
        stderr: "ignore",
      },
    );

    const code = await child.exited;

    const left = await Array.fromAsync(
      new Bun.Glob("afktory-*").scan({ cwd: root, onlyFiles: false }),
    );
    expect([code, left]).toEqual([143, []]);
  });
});
