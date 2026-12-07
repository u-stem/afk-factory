import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { editInEditor } from "@/cli/editor";

// 本物のエディタは動かさない。偽のエディタ(シェルのスクリプト)が、渡された引数と、ファイルの中身と、許可を記録し、決めた中身を書く。
let root = "";
let scripts = "";
let record = "";

// 偽のエディタを作り、そのコマンドを返す。置き場の名前には空白を入れて、引用符で書く道を通す。
async function editor(name: string, body: string): Promise<string> {
  const path = join(scripts, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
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
  root = await mkdtemp(join(tmpdir(), "afkctl-editor-"));
  scripts = join(root, "fake editors");
  await mkdir(scripts);
  record = join(root, "record");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const recordBody = () => RECORD.replace("__RECORD__", record);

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
      EDITOR: "afkctl-no-such-editor",
      PATH: root,
    });

    expect(outcome).toEqual({
      kind: "not_found",
      command: "afkctl-no-such-editor",
    });
  });

  test("stops at text larger than the limit", async () => {
    const command = await editor("big", `printf '12345678901' > "$1"`);

    const outcome = await editInEditor("x", 10, { EDITOR: command });

    expect(outcome).toEqual({ kind: "too_large" });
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
