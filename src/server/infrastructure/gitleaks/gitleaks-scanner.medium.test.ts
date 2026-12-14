import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import { createGitleaksScanner } from "@/server/infrastructure/gitleaks/gitleaks-scanner";
import { joinTexts } from "@/server/infrastructure/gitleaks/text-batch";

// すぐ終わる走査が、負荷が高くても間に合う長さ。
const TIMEOUT_MS = 30_000;
const FULL_NAME = "acme/web";
const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// github-pat のルールに当たる値。ソースに続けて書くと、リポジトリ自身の gitleaks に当たるので、実行時に組み立てる。
const TOKEN = [
  "ghp",
  Array.from({ length: 36 }, (_, i) => CHARS[(i * 7 + 3) % CHARS.length]).join(
    "",
  ),
].join("_");

function realGitleaks(): string {
  const found = Bun.which("gitleaks");
  if (found === null) throw new Error("gitleaks is not on the PATH");
  return found;
}

let root: string;
let source: string;
let reposDir: string;
let start: string;

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    {
      cwd,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

// 元のリポジトリにファイルを書いてコミットし、複製に取り込んで、そのコミットの SHA を返す。
// `gitArgs` は、`commit` の前に git へ渡す設定(`-c` など)。
function commit(
  files: Record<string, string>,
  message = "change",
  gitArgs: string[] = [],
): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(source, path, ".."), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  git(source, "add", "-A");
  git(source, ...gitArgs, "commit", "-q", "--allow-empty", "-m", message);
  git(clone(), "fetch", "-q", source, "+main:main");
  return git(source, "rev-parse", "HEAD");
}

// 手で組んだ生のコミットのオブジェクトの、メッセージより前(ヘッダーと空の行)。親は着手のコミット。
function rawHeader(): string {
  const tree = git(clone(), "rev-parse", `${start}^{tree}`);
  return `tree ${tree}\nparent ${start}\nauthor t <t@example.com> 0 +0000\ncommitter t <t@example.com> 0 +0000\n\n`;
}

// 生のコミットのオブジェクトを、複製に書き、その SHA を返す。`git commit` は作らない形も書ける。
function writeRawCommit(text: string): string {
  const object = join(root, "commit-object");
  writeFileSync(object, text);
  return git(
    clone(),
    "hash-object",
    "-t",
    "commit",
    "--literally",
    "-w",
    object,
  );
}

// 1回の文の走査に収まらない文があるときの、失敗の詳細。
const TOO_LARGE =
  "a text to scan is larger than 64 KiB, which the scan does not split safely";

// 文の走査の入力の、先頭の見張りの行の長さ(改行を含む)。
const CANARY_LINE_BYTES = joinTexts([{ text: "x" }]).indexOf("\n") + 1;

function clone(): string {
  return join(reposDir, `${FULL_NAME}.git`);
}

function scanner(command = realGitleaks(), timeoutMs = TIMEOUT_MS) {
  return createGitleaksScanner({
    command,
    reposDir,
    env: { PATH: process.env.PATH, HOME: root },
    timeoutMs,
    checkTimeoutMs: TIMEOUT_MS,
  });
}

// tsconfig の exactOptionalPropertyTypes に合わせ、省いた欄に undefined を渡せる形にする。
function scan(
  to: string,
  options: {
    from?: string | undefined;
    ignoreFrom?: string | undefined;
    signal?: AbortSignal | undefined;
    fullName?: string | undefined;
  } = {},
) {
  return scanner().scan({
    fullName: options.fullName ?? FULL_NAME,
    from: options.from ?? start,
    // 省くと、範囲の起点と同じコミットから除外を読む。
    ignoreFrom: options.ignoreFrom ?? options.from ?? start,
    to,
    signal: options.signal ?? new AbortController().signal,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gitleaks-scanner-"));
  source = join(root, "source");
  reposDir = join(root, "repos");
  mkdirSync(source);
  git(source, "init", "-q", "--object-format=sha1", "-b", "main");
  git(source, "commit", "-q", "--allow-empty", "-m", "init");
  mkdirSync(join(reposDir, "acme"), { recursive: true });
  git(root, "clone", "-q", "--bare", source, clone());
  start = git(source, "rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("createGitleaksScanner", () => {
  describe("scan", () => {
    test("reports commits without secrets as clean", async () => {
      const head = commit({ "a.txt": "hello\n" });

      expect(await scan(head)).toEqual({ kind: "clean" });
    });

    test("reports the rule, file, line and commit of a secret", async () => {
      const head = commit({ "a.txt": `x\ntoken = "${TOKEN}"\n` });

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          {
            kind: "file",
            rule: "github-pat",
            file: "a.txt",
            line: 2,
            commit: head,
          },
        ],
      });
    });

    test("finds a secret that a later commit removed", async () => {
      commit({ "a.txt": `token = "${TOKEN}"\n` });
      const head = commit({ "a.txt": "gone\n" });

      expect((await scan(head)).kind).toBe("found");
    });

    test.each([
      [
        "a gitleaks:allow comment",
        { "a.txt": `token = "${TOKEN}" # gitleaks:allow\n` },
      ],
      [
        "a committed .gitleaks.toml",
        {
          ".gitleaks.toml":
            '[extend]\nuseDefault = true\n[allowlist]\npaths = ["a.txt"]\n',
          "a.txt": `token = "${TOKEN}"\n`,
        },
      ],
      [
        "a committed .gitleaksignore",
        {
          ".gitleaksignore": "a.txt:github-pat:1\n",
          "a.txt": `token = "${TOKEN}"\n`,
        },
      ],
    ])("finds a secret despite %s", async (_case, files) => {
      const head = commit(files);

      expect((await scan(head)).kind).toBe("found");
    });

    test.each([
      [
        "a .gitleaksignore at the root of the clone",
        ".gitleaksignore",
        "a.txt:github-pat:1\n",
      ],
      [
        "a .gitleaks.toml at the root of the clone",
        ".gitleaks.toml",
        '[extend]\nuseDefault = true\n[allowlist]\npaths = ["a.txt"]\n',
      ],
      ["binary attributes in the clone", "info/attributes", "* -diff\n"],
    ])("finds a secret despite %s", async (_case, path, text) => {
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });
      mkdirSync(join(clone(), path, ".."), { recursive: true });
      writeFileSync(join(clone(), path), text);

      expect((await scan(head)).kind).toBe("found");
    });

    test("finds a secret despite diff settings in the clone config", async () => {
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });
      git(root, "--git-dir", clone(), "config", "diff.noprefix", "true");

      expect((await scan(head)).kind).toBe("found");
    });

    test("finds a secret despite user attributes in the home folder", async () => {
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });
      mkdirSync(join(root, ".config", "git"), { recursive: true });
      writeFileSync(join(root, ".config", "git", "attributes"), "* -diff\n");

      expect((await scan(head)).kind).toBe("found");
    });

    test("tells git to skip the system attributes", async () => {
      const spy = join(root, "spy-gitleaks");
      writeFileSync(
        spy,
        `#!/bin/sh\nprintf %s "$GIT_ATTR_NOSYSTEM" > "${root}/attr"\n`,
        {
          mode: 0o755,
        },
      );
      const head = commit({ "a.txt": "hello\n" });

      await scanner(spy).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(readFileSync(join(root, "attr"), "utf8")).toBe("1");
    });

    test("fails the scan when the commits to push include a merge commit", async () => {
      git(source, "checkout", "-q", "-b", "side");
      writeFileSync(join(source, "side.txt"), "side\n");
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "side");
      git(source, "checkout", "-q", "main");
      writeFileSync(join(source, "main.txt"), "main\n");
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "main");
      git(source, "merge", "-q", "--no-ff", "-m", "merge", "side");
      git(clone(), "fetch", "-q", source, "+main:main");
      const head = git(source, "rev-parse", "HEAD");

      expect(await scan(head)).toEqual({
        kind: "failed",
        detail:
          "the commits to push include a merge commit, which gitleaks does not scan",
      });
    });

    // commit-graph は、複製の `objects/info` に置かれ、親を偽れる。見るためのリポジトリは、読まない。
    test("fails the scan when a forged commit-graph hides a merge commit", async () => {
      git(source, "checkout", "-q", "-b", "side");
      writeFileSync(join(source, "side.txt"), "side\n");
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "side");
      git(source, "checkout", "-q", "main");
      writeFileSync(join(source, "main.txt"), "main\n");
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "main");
      git(source, "merge", "-q", "--no-ff", "-m", "merge", "side");
      const merge = git(source, "rev-parse", "HEAD");
      // 偽の親は、マージの後ろのコミットからたどるときに効く。
      const head = commit({ "after.txt": "after\n" });
      forgeMergeAsSingleParent(clone(), merge, (...args) => git(root, ...args));

      expect(await scan(head)).toEqual({
        kind: "failed",
        detail:
          "the commits to push include a merge commit, which gitleaks does not scan",
      });
    });

    test("passes a finding listed in the .gitleaksignore of the start commit", async () => {
      const from = commit({ ".gitleaksignore": "a.txt:github-pat:1\n" });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
    });

    test("passes a finding listed in the .gitleaksignore of the ignore source, not of the range start", async () => {
      const ignoreFrom = commit({ ".gitleaksignore": "a.txt:github-pat:1\n" });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      // 範囲の起点は、除外のファイルを持たない着手前のコミット。
      expect(await scan(head, { from: start, ignoreFrom })).toEqual({
        kind: "clean",
      });
    });

    test("finds a secret whose ignore line only the range start has", async () => {
      const from = commit({ ".gitleaksignore": "a.txt:github-pat:1\n" });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      // 除外の出どころは、除外のファイルを持たない着手前のコミット。
      expect((await scan(head, { from, ignoreFrom: start })).kind).toBe(
        "found",
      );
    });

    test("finds a secret whose ignore line only a later commit added", async () => {
      const from = commit({ "b.txt": "hello\n" });
      const head = commit({
        ".gitleaksignore": "a.txt:github-pat:1\n",
        "a.txt": `token = "${TOKEN}"\n`,
      });

      expect((await scan(head, { from })).kind).toBe("found");
    });

    // 走査は、参照を持たない見るためのリポジトリから除外を読むので、複製の置き換えの参照は効かない。
    // `GIT_NO_REPLACE_OBJECTS` は念のための備えで、このテストはそれだけを確かめるものではない。
    test("finds a secret despite a replace ref that forges the ignore file of the start commit", async () => {
      // 着手のコミットを、`.gitleaksignore` を持つ別の根のコミットに置き換える。複製の参照を通して読むと、除外が効いてしまう。
      git(source, "checkout", "-q", "--orphan", "forged");
      writeFileSync(join(source, ".gitleaksignore"), "a.txt:github-pat:1\n");
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "forged");
      const forged = git(source, "rev-parse", "HEAD");
      git(source, "checkout", "-q", "main");
      git(clone(), "fetch", "-q", source, "forged:forged");
      git(root, "--git-dir", clone(), "replace", start, forged);
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect((await scan(head)).kind).toBe("found");
    });

    test("does not scan the start commit or earlier", async () => {
      const from = commit({ "a.txt": `token = "${TOKEN}"\n` });
      const head = commit({ "b.txt": "hello\n" });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
    });

    test("reports the rule, line and commit of a secret in a commit message", async () => {
      const head = commit({ "a.txt": "hello\n" }, `fix\n\ntoken ${TOKEN}`);

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          { kind: "message", rule: "github-pat", line: 3, commit: head },
        ],
      });
    });

    test("finds the line of a secret in a later commit message", async () => {
      commit({ "a.txt": "a\n" }, "first\n\nwith a body");
      const head = commit({ "b.txt": "b\n" }, `second\n\ntoken ${TOKEN}`);

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          { kind: "message", rule: "github-pat", line: 3, commit: head },
        ],
      });
    });

    test("reports secrets in both the files and the messages", async () => {
      const head = commit(
        { "a.txt": `token = "${TOKEN}"\n` },
        `token ${TOKEN}`,
      );

      const result = await scan(head);

      expect(
        result.kind === "found" ? result.findings.map((f) => f.kind) : [],
      ).toEqual(["file", "message"]);
    });

    test("does not scan the message of the start commit", async () => {
      const from = commit({ "a.txt": "a\n" }, `token ${TOKEN}`);
      const head = commit({ "b.txt": "b\n" });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
    });

    test("finds a secret in a message despite the .gitleaksignore of the start commit", async () => {
      const from = commit({ ".gitleaksignore": ":github-pat:1\n" });
      const head = commit({ "a.txt": "a\n" }, `token ${TOKEN}`);

      expect((await scan(head, { from })).kind).toBe("found");
    });

    test.each([
      ["UTF-16LE", "UTF-16LE"],
      ["ISO-2022-JP", "ISO-2022-JP"],
    ])(
      "fails the scan for a commit that declares the encoding %s",
      async (_case, encoding) => {
        // ESC の並びで値を割る。git log の読み替えの後でだけ、値がつながる。
        const head = commit(
          { "a.txt": "a\n" },
          `x ${TOKEN.slice(0, 22)}\x1b(B${TOKEN.slice(22)}`,
          ["-c", `i18n.commitEncoding=${encoding}`],
        );

        expect(await scan(head)).toEqual({
          kind: "failed",
          detail: `a commit to push declares the encoding ${encoding}, which the scan does not decode`,
        });
      },
    );

    test("scans a message whose commit declares the encoding utf8", async () => {
      const head = commit({ "a.txt": "a\n" }, `token ${TOKEN}`, [
        "-c",
        "i18n.commitEncoding=utf8",
      ]);

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          { kind: "message", rule: "github-pat", line: 1, commit: head },
        ],
      });
    });

    test("reports a secret in the author name as a header finding", async () => {
      const head = commit({ "a.txt": "a\n" }, "fix", [
        "-c",
        `author.name=bot ${TOKEN}`,
      ]);

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [{ kind: "header", rule: "github-pat", commit: head }],
      });
    });

    test("fails the scan when a commit carries a file signature that makes gitleaks skip the input", async () => {
      // `ustar` が、文の走査の入力の 257 バイト目に来る。gitleaks はそこで入力を tar とみなし、走査せずに終わる。
      const header = rawHeader();
      const padding = "x".repeat(257 - CANARY_LINE_BYTES - header.length);
      const head = writeRawCommit(`${header}${padding}ustar\ntoken ${TOKEN}\n`);

      expect(await scan(head)).toEqual({
        kind: "failed",
        detail: "gitleaks skipped part of the text to scan",
      });
    });

    test("finds secrets in the first and the last of commits that need several gitleaks runs", async () => {
      // 生のオブジェクトを合わせると 64 KiB を超えるので、文の走査が3回に分かれる。
      // 最後のコミットは、前のコミットと同じ回で走査される。
      const padding = "-".repeat(30_000);
      const first = commit(
        { "0.txt": "0\n" },
        `part 0\n\ntoken ${TOKEN}\n${padding}`,
      );
      for (let i = 1; i < 5; i += 1) {
        commit({ [`${i}.txt`]: `${i}\n` }, `part ${i}\n\n${padding}`);
      }
      const head = commit({ "z.txt": "z\n" }, `last\n\nline\ntoken ${TOKEN}`);

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          { kind: "message", rule: "github-pat", line: 3, commit: first },
          { kind: "message", rule: "github-pat", line: 4, commit: head },
        ],
      });
      // コミットを6つ作り、gitleaks を3回起こすので、並行して流すと、既定の5秒を超えることがある。
    }, 20_000);

    test("fails the scan when a single commit is larger than one gitleaks run takes", async () => {
      const head = commit({ "a.txt": "a\n" }, `fix\n\n${"-".repeat(70_000)}`);

      expect(await scan(head)).toEqual({
        kind: "failed",
        detail: TOO_LARGE,
      });
    });

    test("reports no commits to scan as clean", async () => {
      expect(await scan(start)).toEqual({ kind: "clean" });
    });

    test("fails the scan when git cannot read the commits", async () => {
      // 差分の走査の後に、複製のオブジェクトを消す偽の gitleaks。メッセージの読み出しが失敗する。
      const spy = join(root, "spy-gitleaks");
      writeFileSync(
        spy,
        [
          "#!/bin/sh",
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
          `rm -rf "${clone()}/objects"`,
        ].join("\n"),
        { mode: 0o755 },
      );
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(spy).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result.kind === "failed" ? result.detail.split("\n")[0] : "").toBe(
        "git could not read the commits to scan",
      );
    });

    test.each([
      [
        "git does not finish listing the commits",
        'if [ "$arg" = "--reverse" ]; then exec sleep 30; fi',
        "git could not read the commits to scan",
        1000,
      ],
      [
        "git lists something that is not a SHA",
        'if [ "$arg" = "--reverse" ]; then echo garbage; exit 0; fi',
        "git could not read the commits to scan",
        TIMEOUT_MS,
      ],
      [
        "git cannot read a commit",
        'if [ "$arg" = "commit" ]; then echo boom >&2; exit 1; fi',
        "git could not read the commits to scan\n\nboom",
        TIMEOUT_MS,
      ],
    ])("fails the scan when %s", async (_case, onArg, detail, timeoutMs) => {
      // 指定した引数の呼び出しだけを偽る git。ほかの呼び出しは本物の git に渡す。
      const bin = join(root, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "git"),
        [
          "#!/bin/sh",
          `for arg in "$@"; do ${onArg}; done`,
          `exec "${Bun.which("git")}" "$@"`,
        ].join("\n"),
        { mode: 0o755 },
      );
      const spy = join(root, "spy-gitleaks");
      writeFileSync(
        spy,
        [
          "#!/bin/sh",
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
        ].join("\n"),
        { mode: 0o755 },
      );
      const head = commit({ "a.txt": "hello\n" });

      const result = await createGitleaksScanner({
        command: spy,
        reposDir,
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: root },
        timeoutMs,
        checkTimeoutMs: TIMEOUT_MS,
      }).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result).toEqual({ kind: "failed", detail });
    });

    test("fails the scan when gitleaks cannot scan the commits", async () => {
      // 差分の走査は空の報告で終え、文の走査は報告なしで失敗する偽の gitleaks。
      const spy = join(root, "spy-gitleaks");
      writeFileSync(
        spy,
        [
          "#!/bin/sh",
          '[ "$1" = "dir" ] && exit 1',
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
        ].join("\n"),
        { mode: 0o755 },
      );
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(spy).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result).toEqual({
        kind: "failed",
        detail: "gitleaks exited with code 1 without a readable report",
      });
    });

    test.each<[string, { to?: string; fullName?: string }]>([
      ["an unknown commit", { to: "d".repeat(40) }],
      ["a missing clone", { fullName: "acme/missing" }],
    ])("fails the scan for %s", async (_case, input) => {
      const head = commit({ "a.txt": "hello\n" });

      const result = await scan(input.to ?? head, { fullName: input.fullName });

      expect(result.kind).toBe("failed");
    });

    test.each<[string, { from?: string; ignoreFrom?: string; to?: string }]>([
      ["from", { from: "--output=x" }],
      ["ignoreFrom", { ignoreFrom: "--output=x" }],
      ["to", { to: "-x" }],
      ["a short from", { from: "abc123" }],
      ["a short ignoreFrom", { ignoreFrom: "abc123" }],
      ["an uppercase to", { to: "A".repeat(40) }],
    ])("fails the scan when %s is not a SHA", async (_case, input) => {
      const head = commit({ "a.txt": "hello\n" });

      expect(
        await scan(input.to ?? head, {
          from: input.from,
          ignoreFrom: input.ignoreFrom,
        }),
      ).toEqual({
        kind: "failed",
        detail: "the commits to scan are not given as SHAs",
      });
    });

    test("fails the scan when gitleaks cannot be started", async () => {
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(join(root, "no-such-gitleaks")).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result).toEqual({
        kind: "failed",
        detail: "gitleaks could not be started",
      });
    });

    test("fails the scan when gitleaks does not finish in time", async () => {
      const slow = join(root, "slow-gitleaks");
      writeFileSync(slow, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(slow, 2000).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result).toEqual({
        kind: "failed",
        detail: "gitleaks was stopped or did not finish in time",
      });
    });

    test("fails the scan when stopped", async () => {
      const head = commit({ "a.txt": "hello\n" });
      const controller = new AbortController();
      controller.abort();

      expect((await scan(head, { signal: controller.signal })).kind).toBe(
        "failed",
      );
    });

    test.each([
      ["finishes", '#!/bin/sh\npwd -P > "$ROOT/cwd"\n', TIMEOUT_MS],
      [
        "does not finish in time",
        '#!/bin/sh\npwd -P > "$ROOT/cwd"\nexec sleep 30\n',
        2000,
      ],
    ])(
      "removes its temporary folder when gitleaks %s",
      async (_case, script, timeoutMs) => {
        const spy = join(root, "spy-gitleaks");
        writeFileSync(spy, script.replace("$ROOT", root), { mode: 0o755 });
        const head = commit({ "a.txt": "hello\n" });

        await scanner(spy, timeoutMs).scan({
          fullName: FULL_NAME,
          from: start,
          ignoreFrom: start,
          to: head,
          signal: new AbortController().signal,
        });

        expect(existsSync(readFileSync(join(root, "cwd"), "utf8").trim())).toBe(
          false,
        );
      },
    );
  });

  describe("scanText", () => {
    function scanText(title: string, body: string, command = realGitleaks()) {
      return scanner(command).scanText({
        title,
        body,
        signal: new AbortController().signal,
      });
    }

    test("reports text without secrets as clean", async () => {
      expect(
        await scanText("feat: add search", "## 何を変えたか\n\n検索"),
      ).toEqual({ kind: "clean" });
    });

    test("reports a secret in the body with its line", async () => {
      expect(await scanText("feat: x", `a\n\ntoken ${TOKEN}`)).toEqual({
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "github-pat", field: "body", line: 3 },
        ],
      });
    });

    test("reports a secret in the title", async () => {
      expect(await scanText(`feat: ${TOKEN}`, "body")).toEqual({
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
        ],
      });
    });

    test("finds a secret in the body when the title starts with a file signature", async () => {
      expect(
        await scanText("%PDF-1.4 support in the exporter", `token ${TOKEN}`),
      ).toEqual({
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "github-pat", field: "body", line: 1 },
        ],
      });
    });

    test("fails the scan when the body carries a file signature that makes gitleaks skip the input", async () => {
      // `ustar` が、文の走査の入力の 257 バイト目に来る。題の後ろの空の行までが 2 バイト。
      const title = "t";
      const padding = "x".repeat(257 - CANARY_LINE_BYTES - title.length - 2);

      expect(await scanText(title, `${padding}ustar\ntoken ${TOKEN}`)).toEqual({
        kind: "failed",
        detail: "gitleaks skipped part of the text to scan",
      });
    });

    test("finds a secret near the end of a one-line body that fills a whole gitleaks run", async () => {
      // 入力がちょうど 64 KiB になる本文。空の行がないので、gitleaks が入力を切れば値を見落とす。
      const title = "feat: x";
      const tail = "-".repeat(40);
      const room = 65_536 - joinTexts([{ text: title }, { text: "" }]).length;
      const body = `${"-".repeat(room - TOKEN.length - tail.length)}${TOKEN}${tail}`;

      expect(await scanText(title, body)).toEqual({
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "github-pat", field: "body", line: 1 },
        ],
      });
    });

    test("fails the scan for a body that gitleaks would read in more than one fragment", async () => {
      // gitleaks は入力を 100 KB ずつ読み、続きの最大 25 KB から空の行を探して切る。境目をまたぐ値は、見張りの行が両方出ても見落とされる。
      const body = `${"-".repeat(124_900)}${TOKEN}${"-".repeat(30_000)}`;

      expect(await scanText("feat: x", body)).toEqual({
        kind: "failed",
        detail: TOO_LARGE,
      });
    });

    test("finds a secret despite a gitleaks:allow comment", async () => {
      expect(
        (await scanText("feat: x", `token ${TOKEN} # gitleaks:allow`)).kind,
      ).toBe("found");
    });

    test("fails the scan when gitleaks cannot be started", async () => {
      expect(await scanText("t", "b", join(root, "no-such-gitleaks"))).toEqual({
        kind: "failed",
        detail: "gitleaks could not be started",
      });
    });

    test("removes its temporary folder", async () => {
      const spy = join(root, "spy-gitleaks");
      writeFileSync(spy, `#!/bin/sh\npwd -P > "${root}/cwd"\n`, {
        mode: 0o755,
      });

      await scanText("t", "b", spy);

      expect(existsSync(readFileSync(join(root, "cwd"), "utf8").trim())).toBe(
        false,
      );
    });
  });

  describe("available", () => {
    test("reports an installed gitleaks", async () => {
      expect(await scanner().available()).toBe(true);
    });

    test("reports a missing gitleaks", async () => {
      expect(await scanner(join(root, "no-such-gitleaks")).available()).toBe(
        false,
      );
    });
  });
});
