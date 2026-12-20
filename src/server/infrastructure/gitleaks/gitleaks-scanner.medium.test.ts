import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import { createGitleaksScanner } from "@/server/infrastructure/gitleaks/gitleaks-scanner";
import {
  clone,
  commit,
  FULL_NAME,
  git,
  reposDir,
  root,
  scan,
  scanner,
  source,
  start,
  TIMEOUT_MS,
  TOKEN,
  useScratch,
} from "@/server/infrastructure/gitleaks/gitleaks-scanner.test-support";

useScratch();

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
      placeFakeCommand(spy, `printf %s "$GIT_ATTR_NOSYSTEM" > "${root}/attr"`);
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

    test("reports no commits to scan as clean", async () => {
      expect(await scan(start)).toEqual({ kind: "clean" });
    });

    test("fails the scan when git cannot read the commits", async () => {
      // 差分の走査の後に、複製のオブジェクトを消す偽の gitleaks。メッセージの読み出しが失敗する。
      const spy = join(root, "spy-gitleaks");
      placeFakeCommand(
        spy,
        [
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
          `rm -rf "${clone()}/objects"`,
        ].join("\n"),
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
      placeFakeCommand(
        join(bin, "git"),
        [
          `for arg in "$@"; do ${onArg}; done`,
          `exec "${Bun.which("git")}" "$@"`,
        ].join("\n"),
      );
      const spy = join(root, "spy-gitleaks");
      placeFakeCommand(
        spy,
        [
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
        ].join("\n"),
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
      placeFakeCommand(
        spy,
        [
          '[ "$1" = "dir" ] && exit 1',
          'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then printf "[]" > "$2"; fi; shift; done',
        ].join("\n"),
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
      placeFakeCommand(slow, "exec sleep 30");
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
      ["finishes", 'pwd -P > "$ROOT/cwd"', TIMEOUT_MS],
      ["does not finish in time", 'pwd -P > "$ROOT/cwd"\nexec sleep 30', 2000],
    ])(
      "removes its temporary folder when gitleaks %s",
      async (_case, script, timeoutMs) => {
        const spy = join(root, "spy-gitleaks");
        placeFakeCommand(spy, script.replace("$ROOT", root));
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
