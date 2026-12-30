import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { COMMANDS } from "@/cli/commands";
import { renderCompletion, type Shell } from "@/cli/completion";

// 出したスクリプトを、本物のシェルに読ませる。構文を確かめ、bash と zsh は、補完の関数を直に呼んで、候補を確かめる。
// サーバーの代わりに、決まった候補を出す偽の `afktory` を PATH の先頭に置く。
// シェルが入っていなければ、手元では、そのシェルの検査を飛ばす。CI では飛ばさず、失敗にする。

let root = "";
let bin = "";
let marker = "";

// CI(`CI` が空でない)では、シェルの入っていないランナーが、検査を黙って飛ばさないようにする。
const IN_CI = (process.env["CI"] ?? "") !== "";

// 入っていないシェルの検査を飛ばすか。CI では、入っていなくても飛ばさない。
function skipsMissingShell(installed: boolean, inCi: boolean): boolean {
  return !installed && !inCi;
}

const ZSH_SKIPPED = skipsMissingShell(Bun.which("zsh") !== null, IN_CI);

// 名前の中に、コマンドを書いたもの。シェルが実行すると、印のファイルができる。
const injections = () => [
  `$(touch ${marker})`,
  `\`touch ${marker}\``,
  "x${IFS}y",
];

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

const script = (shell: Shell, name: string) => join(root, name + "." + shell);

// 偽の `afktory` が出す候補。種類ごとの `bin/<種類>.tsv` を、そのまま出す。
const ITEMS = "16\tログインを直す\n12\t別のタスク\n";
const PRODUCTS =
  "ストア\tacme/store-web\nMy Shop\tacme/shop\nストア 日本\tacme/jp\n";

// 本物の `afktory __complete` と同じく、どの行も改行で終える。
async function writeCandidates(kind: string, text: string) {
  await writeFile(
    join(bin, `${kind}.tsv`),
    text.endsWith("\n") ? text : `${text}\n`,
  );
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afktory-completion-"));
  bin = join(root, "bin");
  marker = join(root, "marker");
  await mkdir(bin);
  placeFakeCommand(
    join(bin, "afktory"),
    ['here=$(dirname "$0")', 'cat "$here/$2.tsv" 2>/dev/null'].join("\n"),
  );
  await writeCandidates("item", ITEMS);
  await writeCandidates("product", PRODUCTS);
  for (const shell of ["zsh", "bash"] as const) {
    await writeFile(
      script(shell, "afktory"),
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

describe.each(["zsh", "bash"] as const)("the script for %s", (shell) => {
  const skipped = skipsMissingShell(Bun.which(shell) !== null, IN_CI);

  test.skipIf(skipped)("has no syntax error", async () => {
    const result = await run([shell, "-n", script(shell, "afktory")]);

    expect([result.code, result.stderr]).toEqual([0, ""]);
  });
});

describe("skipsMissingShell", () => {
  test.each([
    ["missing on a laptop", false, false, true],
    ["missing in CI", false, true, false],
    ["installed on a laptop", true, false, false],
    ["installed in CI", true, true, false],
  ])("decides whether to skip (%s)", (_case, installed, inCi, skipped) => {
    expect(skipsMissingShell(installed, inCi)).toBe(skipped);
  });
});

describe("the shells in CI", () => {
  test.skipIf(!IN_CI)("zsh and bash are installed", () => {
    const missing = ["zsh", "bash"].filter(
      (shell) => Bun.which(shell) === null,
    );

    expect(missing).toEqual([]);
  });
});

describe("the script for zsh, loaded", () => {
  test.skipIf(ZSH_SKIPPED)(
    "defines the function that completes afktory",
    async () => {
      const result = await run([
        "zsh",
        "-f",
        "-c",
        `source ${script("zsh", "afktory")} && whence -w _afktory`,
      ]);

      expect([result.code, result.stdout]).toEqual([0, "_afktory: function\n"]);
    },
  );
});

// 試す bash。macOS の /bin/bash は 3.2 で、PATH の bash は、新しいことが多い。どちらも、あれば試す。
const BASHES: (readonly [string, string])[] = [];
for (const path of ["/bin/bash", Bun.which("bash")]) {
  if (
    path !== null &&
    (await Bun.file(path).exists()) &&
    !BASHES.some(([, known]) => known === path)
  ) {
    BASHES.push([path, path]);
  }
}

describe.each(BASHES)("the script for bash (%s), run", (_name, shellPath) => {
  // `afktory <words>` の最後の語を、補完の途中として、候補を並べる。
  async function candidates(...words: string[]): Promise<string[]> {
    const list = words.map((word) => `'${word}'`).join(" ");
    const result = await run([
      shellPath,
      "--norc",
      "-c",
      [
        `source ${script("bash", "afktory")}`,
        `COMP_WORDS=(afktory ${list})`,
        `COMP_CWORD=${words.length}`,
        "_afktory",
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
      "request-audit",
      "request-changes",
      "request-rereview",
      "resolve-conflict",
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
      "setup",
      "investigation",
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
    expect(await candidates("completion", "")).toEqual(["zsh", "bash"]);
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
      "ストア\\ 日本",
    ]);
  });

  test("keeps Japanese names as they are instead of the $'\\343…' form", async () => {
    const found = await candidates("list", "-p", "ストア");

    expect(found).toEqual(["ストア", "ストア\\ 日本"]);
  });

  test("offers only the products that start with what is typed", async () => {
    expect(await candidates("list", "-p", "My")).toEqual(["My\\ Shop"]);
  });

  test("matches a name that was typed with its backslash", async () => {
    expect(await candidates("list", "-p", "ストア\\ ")).toEqual([
      "ストア\\ 日本",
    ]);
  });

  test("matches a name that was typed after a quote", async () => {
    expect(await candidates("list", "-p", '"My')).toEqual(["My\\ Shop"]);
  });

  test("offers the commands for help", async () => {
    expect(await candidates("help", "mo")).toEqual(["move"]);
  });

  test("offers nothing for the free text of an option", async () => {
    expect(await candidates("add", "t", "--description", "")).toEqual([]);
  });

  test("offers files after --description-file", async () => {
    const found = await candidates("add", "t", "-F", `${root}/afktory.b`);

    expect(found).toEqual([`${root}/afktory.bash`]);
  });

  test("offers nothing for the title of add", async () => {
    expect(await candidates("add", "")).toEqual([]);
  });

  test("offers nothing when the server does not answer", async () => {
    const result = await run([
      shellPath,
      "--norc",
      "-c",
      [
        `source ${script("bash", "afktory")}`,
        `PATH=${join(root, "nowhere")}:/usr/bin:/bin`,
        "COMP_WORDS=(afktory hold '')",
        "COMP_CWORD=2",
        "_afktory",
        'printf "%s\\n" "${COMPREPLY[@]}"',
      ].join("\n"),
    ]);

    expect([result.code, result.stdout.trim()]).toEqual([0, ""]);
  });

  // 名前に、シェルの記号や引用符を含むプロダクト。補完の結果を、そのまま `eval` で読むと、元の名前に戻らなければならない。
  const HOSTILE = [
    "ストア 日本",
    "it's",
    'say "hi"',
    "a;b|c&d",
    "back\\slash",
    "star*?[x]",
    "~home",
    "#hash",
    "!bang",
    "{a,b}",
    "<in>(out)",
  ];

  // 敵意のある名前のプロダクトを補完させ、結果を `eval` で読み戻す。読み戻した名前と、印のファイルができたかを返す。
  async function readBack() {
    await writeCandidates(
      "product",
      [...HOSTILE, ...injections()].map((name) => `${name}\tacme/x`).join("\n"),
    );
    const result = await run([
      shellPath,
      "--norc",
      "-c",
      [
        `source ${script("bash", "afktory")}`,
        "COMP_WORDS=(afktory list -p '')",
        "COMP_CWORD=3",
        "_afktory",
        'for entry in "${COMPREPLY[@]}"; do eval "printf \'%s\\n\' $entry"; done',
      ].join("\n"),
    ]);
    await writeCandidates("product", PRODUCTS);
    return {
      names: result.stdout.split("\n").filter((line) => line !== ""),
      made: await exists(marker),
    };
  }

  test("quotes every name so that the shell reads back the same name", async () => {
    const { names } = await readBack();

    expect(names).toEqual([...HOSTILE, ...injections()]);
  });

  test("does not run anything that a name contains", async () => {
    const { made } = await readBack();

    expect(made).toBe(false);
  });
});

// zsh の `compadd` と `_wanted` は、補完の中でしか動かない。値と表示を、そのまま出す偽物に替えて、
// サーバーから引く関数が、候補を組み立てるところまでを確かめる。
describe("the functions of zsh that fetch the candidates, run", () => {
  const STUBS = [
    '_wanted() { while [[ $1 != compadd ]]; do shift; done; shift; compadd "$@"; }',
    "compadd() {",
    "  local darr=$2 varr=$4 entry",
    '  for entry in "${(@P)varr}"; do print -r -- "V:$entry"; done',
    '  for entry in "${(@P)darr}"; do print -r -- "D:$entry"; done',
    "}",
  ].join("\n");

  async function fetched(fn: string): Promise<string[]> {
    const result = await run([
      "zsh",
      "-f",
      "-c",
      `${STUBS}\nsource ${script("zsh", "afktory")}\n${fn}`,
    ]);
    return result.stdout.split("\n").filter((line) => line !== "");
  }

  test.skipIf(ZSH_SKIPPED)(
    "gives the numbers as the values and the titles with them",
    async () => {
      expect(await fetched("_afktory_items")).toEqual([
        "V:16",
        "V:12",
        "D:16  ログインを直す",
        "D:12  別のタスク",
      ]);
    },
  );

  const TITLES = () => [
    ...injections().slice(0, 2),
    "%F{red}x%f",
    "a\\b 'c' \"d\"",
    "*?[x]",
  ];

  // 敵意のあるタイトルのタスクを引く。表示の行と、印のファイルができたかを返す。
  async function fetchedTitles() {
    await writeCandidates(
      "item",
      TITLES()
        .map((title, index) => `${index + 1}\t${title}`)
        .join("\n"),
    );
    const lines = await fetched("_afktory_items");
    await writeCandidates("item", ITEMS);
    return { lines, made: await exists(marker) };
  }

  test.skipIf(ZSH_SKIPPED)(
    "keeps a title that looks like a command, a prompt or a glob as plain text",
    async () => {
      const { lines } = await fetchedTitles();

      expect(lines.filter((line) => line.startsWith("D:"))).toEqual(
        TITLES().map((title, index) => `D:${index + 1}  ${title}`),
      );
    },
  );

  test.skipIf(ZSH_SKIPPED)(
    "does not run a title that contains a command",
    async () => {
      const { made } = await fetchedTitles();

      expect(made).toBe(false);
    },
  );

  test.skipIf(ZSH_SKIPPED)(
    "gives the names of the products as the values",
    async () => {
      const lines = await fetched("_afktory_products");

      expect(lines.filter((line) => line.startsWith("V:"))).toEqual([
        "V:ストア",
        "V:My Shop",
        "V:ストア 日本",
      ]);
    },
  );

  test.skipIf(ZSH_SKIPPED)(
    "defines the functions for the canceled, the retryable, the in-review and the awaiting-input items",
    async () => {
      const result = await run([
        "zsh",
        "-f",
        "-c",
        `source ${script("zsh", "afktory")} && whence -w _afktory_canceled_items _afktory_retryable_items _afktory_in_review_items _afktory_awaiting_input_items`,
      ]);

      expect(result.stdout).toBe(
        "_afktory_canceled_items: function\n_afktory_retryable_items: function\n_afktory_in_review_items: function\n_afktory_awaiting_input_items: function\n",
      );
    },
  );
});
