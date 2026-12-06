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

import { createGitleaksScanner } from "@/server/infrastructure/gitleaks/gitleaks-scanner";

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
function commit(files: Record<string, string>, message = "change"): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(source, path, ".."), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  git(source, "add", "-A");
  git(source, "commit", "-q", "--allow-empty", "-m", message);
  git(clone(), "fetch", "-q", source, "+main:main");
  return git(source, "rev-parse", "HEAD");
}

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
    signal?: AbortSignal | undefined;
    fullName?: string | undefined;
  } = {},
) {
  return scanner().scan({
    fullName: options.fullName ?? FULL_NAME,
    from: options.from ?? start,
    to,
    signal: options.signal ?? new AbortController().signal,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "gitleaks-scanner-"));
  source = join(root, "source");
  reposDir = join(root, "repos");
  mkdirSync(source);
  git(source, "init", "-q", "-b", "main");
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

    test("passes a finding listed in the .gitleaksignore of the start commit", async () => {
      const from = commit({ ".gitleaksignore": "a.txt:github-pat:1\n" });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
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

    test.each<[string, { to?: string; fullName?: string }]>([
      ["an unknown commit", { to: "d".repeat(40) }],
      ["a missing clone", { fullName: "acme/missing" }],
    ])("fails the scan for %s", async (_case, input) => {
      const head = commit({ "a.txt": "hello\n" });

      const result = await scan(input.to ?? head, { fullName: input.fullName });

      expect(result.kind).toBe("failed");
    });

    test.each<[string, { from?: string; to?: string }]>([
      ["from", { from: "--output=x" }],
      ["to", { to: "-x" }],
      ["a short from", { from: "abc123" }],
      ["an uppercase to", { to: "A".repeat(40) }],
    ])("fails the scan when %s is not a SHA", async (_case, input) => {
      const head = commit({ "a.txt": "hello\n" });

      expect(await scan(input.to ?? head, { from: input.from })).toEqual({
        kind: "failed",
        detail: "the commits to scan are not given as SHAs",
      });
    });

    test("fails the scan when gitleaks cannot be started", async () => {
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(join(root, "no-such-gitleaks")).scan({
        fullName: FULL_NAME,
        from: start,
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
          to: head,
          signal: new AbortController().signal,
        });

        expect(existsSync(readFileSync(join(root, "cwd"), "utf8").trim())).toBe(
          false,
        );
      },
    );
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
