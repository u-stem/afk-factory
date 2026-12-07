import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { COMMANDS } from "@/cli/commands";
import { renderCompletion, type Shell } from "@/cli/completion";

// 出したスクリプトを、本物のシェルに読ませる。構文を確かめ、bash は、補完の関数を直に呼んで、候補を確かめる。
// サーバーの代わりに、決まった候補を出す偽の `afkctl` を PATH の先頭に置く。シェルが入っていなければ、そのシェルの検査は飛ばす。

let root = "";
let bin = "";

const script = (shell: Shell, name: string) => join(root, name + "." + shell);

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afkctl-completion-"));
  bin = join(root, "bin");
  await mkdir(bin);
  await writeFile(
    join(bin, "afkctl"),
    [
      "#!/bin/sh",
      'case "$2" in',
      '  item) printf "16\\tログインを直す\\n12\\t別の項目\\n" ;;',
      '  product) printf "ストア\\tacme/store-web\\nMy Shop\\tacme/shop\\n" ;;',
      "esac",
      "",
    ].join("\n"),
  );
  await chmod(join(bin, "afkctl"), 0o755);
  for (const shell of ["zsh", "bash", "fish"] as const) {
    await writeFile(
      script(shell, "afkctl"),
      `${renderCompletion(shell, COMMANDS).join("\n")}\n`,
    );
  }
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

// シェルを動かして、標準出力と終了コードを返す。
async function run(command: readonly string[]) {
  const child = Bun.spawn([...command], {
    env: {
      PATH: `${bin}:${process.env["PATH"] ?? ""}`,
      HOME: root,
      LANG: "C.UTF-8",
      LC_ALL: "C.UTF-8",
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

describe.each(["zsh", "bash", "fish"] as const)(
  "the script for %s",
  (shell) => {
    const installed = Bun.which(shell) !== null;

    test.skipIf(!installed)("has no syntax error", async () => {
      const flag = shell === "fish" ? "--no-execute" : "-n";

      const result = await run([shell, flag, script(shell, "afkctl")]);

      expect([result.code, result.stderr]).toEqual([0, ""]);
    });
  },
);

describe("the script for zsh, loaded", () => {
  test.skipIf(Bun.which("zsh") === null)(
    "defines the function that completes afkctl",
    async () => {
      const result = await run([
        "zsh",
        "-f",
        "-c",
        `source ${script("zsh", "afkctl")} && whence -w _afkctl`,
      ]);

      expect([result.code, result.stdout]).toEqual([0, "_afkctl: function\n"]);
    },
  );
});

describe("the script for bash, run", () => {
  // `afkctl <words>` の最後の語を、補完の途中として、候補を並べる。
  async function candidates(...words: string[]): Promise<string[]> {
    const list = words.map((word) => `'${word}'`).join(" ");
    const result = await run([
      "bash",
      "--norc",
      "-c",
      [
        `source ${script("bash", "afkctl")}`,
        `COMP_WORDS=(afkctl ${list})`,
        `COMP_CWORD=${words.length}`,
        "_afkctl",
        'printf "%s\\n" "${COMPREPLY[@]}"',
      ].join("\n"),
    ]);
    return result.stdout.split("\n").filter((line) => line !== "");
  }

  test("offers the commands for the first word", async () => {
    const found = await candidates("");

    expect(found).toEqual(expect.arrayContaining(["list", "add", "help"]));
  });

  test("offers only the commands that start with what is typed", async () => {
    expect((await candidates("re")).toSorted()).toEqual([
      "release",
      "restore",
      "resume",
      "retry",
    ]);
  });

  test("offers the kinds after --kind", async () => {
    expect(await candidates("add", "t", "--kind", "")).toEqual([
      "feature",
      "bug",
      "chore",
    ]);
  });

  test("offers the kinds after -k", async () => {
    expect(await candidates("add", "t", "-k", "b")).toEqual(["bug"]);
  });

  test("offers the statuses after -s", async () => {
    expect(await candidates("list", "-s", "on")).toEqual(["on_hold"]);
  });

  test("offers the options of the command when a dash is typed", async () => {
    const found = await candidates("add", "t", "--k");

    expect(found).toEqual(["--kind"]);
  });

  test("offers the short options too", async () => {
    const found = await candidates("add", "-");

    expect(found).toEqual(expect.arrayContaining(["-k", "-p", "-e", "--edit"]));
  });

  test("offers on and off for auto", async () => {
    expect(await candidates("auto", "")).toEqual(["on", "off"]);
  });

  test("offers the shells for completion", async () => {
    expect(await candidates("completion", "")).toEqual(["zsh", "bash", "fish"]);
  });

  test("offers the numbers of the items from the server", async () => {
    expect(await candidates("hold", "1")).toEqual(["16", "12"]);
  });

  test("offers the numbers again for the next item", async () => {
    expect(await candidates("hold", "16", "")).toEqual(["16", "12"]);
  });

  test("offers the names of the products from the server, quoted for the shell", async () => {
    expect(await candidates("add", "t", "--product", "")).toEqual([
      "ストア",
      "My\\ Shop",
    ]);
  });

  test("offers only the products that start with what is typed", async () => {
    expect(await candidates("list", "-p", "My")).toEqual(["My\\ Shop"]);
  });

  test("offers the commands for help", async () => {
    expect(await candidates("help", "mo")).toEqual(["move"]);
  });

  test("offers nothing for the free text of an option", async () => {
    expect(await candidates("add", "t", "--description", "")).toEqual([]);
  });

  test("offers files after --description-file", async () => {
    const found = await candidates("add", "t", "-F", `${root}/afkctl.b`);

    expect(found).toEqual([`${root}/afkctl.bash`]);
  });

  test("offers nothing for the title of add", async () => {
    expect(await candidates("add", "")).toEqual([]);
  });

  test("offers nothing when the server does not answer", async () => {
    const result = await run([
      "bash",
      "--norc",
      "-c",
      [
        `source ${script("bash", "afkctl")}`,
        `PATH=${join(root, "nowhere")}:/usr/bin:/bin`,
        "COMP_WORDS=(afkctl hold '')",
        "COMP_CWORD=2",
        "_afkctl",
        'printf "%s\\n" "${COMPREPLY[@]}"',
      ].join("\n"),
    ]);

    expect([result.code, result.stdout.trim()]).toEqual([0, ""]);
  });
});
