import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createBetterleaksScanner } from "@/server/infrastructure/betterleaks/betterleaks-scanner";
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
  TOKEN_FINGERPRINT,
  useScratch,
} from "@/server/infrastructure/betterleaks/betterleaks-scanner.test-support";
import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import { forgeObject } from "@/server/infrastructure/git/object-forgery.test-support";

useScratch();

// 見つかったものがない報告を、標準出力に出す、偽の Betterleaks の1行。
const WRITE_EMPTY_REPORT = `printf '%s' '${JSON.stringify({ findings: [], scan: { state: "complete" } })}'`;

describe("createBetterleaksScanner", () => {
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
            fingerprint: TOKEN_FINGERPRINT,
          },
        ],
      });
    });

    test("reports a file whose name alone matches a rule", async () => {
      const head = commit({ "certs/prod.p12": "x\n" });

      expect(await scan(head)).toEqual({
        kind: "found",
        findings: [
          {
            kind: "file",
            rule: "pkcs12-file",
            file: "certs/prod.p12",
            line: null,
            commit: head,
            fingerprint: null,
          },
        ],
      });
    });

    test("reports a file whose name matches a rule for each commit that changes it", async () => {
      const first = commit({ "certs/prod.p12": "x\n" });
      const second = commit({ "certs/prod.p12": "y\n" });

      const result = await scan(second);

      expect(
        result.kind === "found"
          ? result.findings.map((finding) => finding.commit).toSorted()
          : [],
      ).toEqual([first, second].toSorted());
    });

    test("finds a secret that a later commit removed", async () => {
      commit({ "a.txt": `token = "${TOKEN}"\n` });
      const head = commit({ "a.txt": "gone\n" });

      expect((await scan(head)).kind).toBe("found");
    });

    test.each([
      [
        "a betterleaks:allow comment",
        { "a.txt": `token = "${TOKEN}" # betterleaks:allow\n` },
      ],
      [
        "a gitleaks:allow comment",
        { "a.txt": `token = "${TOKEN}" # gitleaks:allow\n` },
      ],
      [
        "a committed .betterleaks.toml",
        {
          ".betterleaks.toml": `prefilter = 'attributes["path"] == "a.txt"'\n[extend]\nuseDefault = true\n`,
          "a.txt": `token = "${TOKEN}"\n`,
        },
      ],
      [
        "a committed .betterleaksignore",
        {
          ".betterleaksignore": `${TOKEN_FINGERPRINT}\n`,
          "a.txt": `token = "${TOKEN}"\n`,
        },
      ],
    ])("finds a secret despite %s", async (_case, files) => {
      const head = commit(files);

      expect((await scan(head)).kind).toBe("found");
    });

    test.each([
      [
        "a .betterleaksignore at the root of the clone",
        ".betterleaksignore",
        `${TOKEN_FINGERPRINT}\n`,
      ],
      [
        "a .betterleaks.toml at the root of the clone",
        ".betterleaks.toml",
        `prefilter = 'attributes["path"] == "a.txt"'\n[extend]\nuseDefault = true\n`,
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
      const spy = join(root, "spy-betterleaks");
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
          "the commits to push include a merge commit, which the scan does not cover",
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
          "the commits to push include a merge commit, which the scan does not cover",
      });
    });

    test("passes a finding listed in the .betterleaksignore of the start commit", async () => {
      const from = commit({ ".betterleaksignore": `${TOKEN_FINGERPRINT}\n` });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
    });

    test("passes a finding listed in the .betterleaksignore of the ignore source, not of the range start", async () => {
      const ignoreFrom = commit({
        ".betterleaksignore": `${TOKEN_FINGERPRINT}\n`,
      });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      // 範囲の起点は、除外のファイルを持たない着手前のコミット。
      expect(await scan(head, { from: start, ignoreFrom })).toEqual({
        kind: "clean",
      });
    });

    test("finds a secret whose ignore line only the range start has", async () => {
      const from = commit({ ".betterleaksignore": `${TOKEN_FINGERPRINT}\n` });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      // 除外の出どころは、除外のファイルを持たない着手前のコミット。
      expect((await scan(head, { from, ignoreFrom: start })).kind).toBe(
        "found",
      );
    });

    test("finds a secret whose ignore line only a later commit added", async () => {
      const from = commit({ "b.txt": "hello\n" });
      const head = commit({
        ".betterleaksignore": `${TOKEN_FINGERPRINT}\n`,
        "a.txt": `token = "${TOKEN}"\n`,
      });

      expect((await scan(head, { from })).kind).toBe("found");
    });

    // 走査は、参照を持たない見るためのリポジトリから除外を読むので、複製の置き換えの参照は効かない。
    // `GIT_NO_REPLACE_OBJECTS` は念のための備えで、このテストはそれだけを確かめるものではない。
    test("finds a secret despite a replace ref that forges the ignore file of the start commit", async () => {
      // 着手のコミットを、`.betterleaksignore` を持つ別の根のコミットに置き換える。複製の参照を通して読むと、除外が効いてしまう。
      git(source, "checkout", "-q", "--orphan", "forged");
      writeFileSync(
        join(source, ".betterleaksignore"),
        `${TOKEN_FINGERPRINT}\n`,
      );
      git(source, "add", "-A");
      git(source, "commit", "-q", "-m", "forged");
      const forged = git(source, "rev-parse", "HEAD");
      git(source, "checkout", "-q", "main");
      git(clone(), "fetch", "-q", source, "forged:forged");
      git(root, "--git-dir", clone(), "replace", start, forged);
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect((await scan(head)).kind).toBe("found");
    });

    test("fails the scan when the ignore file of the start commit is forged in the clone", async () => {
      const from = commit({ ".betterleaksignore": "# none\n" });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });
      const oid = git(clone(), "rev-parse", `${from}:.betterleaksignore`);
      forgeObject(clone(), oid, "blob", `${TOKEN_FINGERPRINT}\n`);

      expect(await scan(head, { from })).toEqual({
        kind: "failed",
        detail: `git cat-file failed: the blob ${oid} in the clone is missing or its content does not match its id`,
      });
      expect(existsSync(`${clone()}.broken`)).toBe(true);
    });

    test("passes a finding whose ignore file also has lines of another form", async () => {
      // 読めない行をそのまま渡すと、Betterleaks が警告を出し、走査できなかったことになる。
      const from = commit({
        ".betterleaksignore": `# fixtures\na.txt:github-pat:1\n${TOKEN_FINGERPRINT}\n`,
      });
      const head = commit({ "a.txt": `token = "${TOKEN}"\n` });

      expect(await scan(head, { from })).toEqual({ kind: "clean" });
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
      // 差分の走査の後に、複製のオブジェクトを消す偽の betterleaks。メッセージの読み出しが失敗する。
      const spy = join(root, "spy-betterleaks");
      placeFakeCommand(
        spy,
        [WRITE_EMPTY_REPORT, `rm -rf "${clone()}/objects"`].join("\n"),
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
      const spy = join(root, "spy-betterleaks");
      placeFakeCommand(spy, [WRITE_EMPTY_REPORT].join("\n"));
      const head = commit({ "a.txt": "hello\n" });

      const result = await createBetterleaksScanner({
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

    test("fails the scan when betterleaks cannot scan the commits", async () => {
      // 差分の走査は空の報告で終え、文の走査は報告なしで失敗する偽の betterleaks。
      const spy = join(root, "spy-betterleaks");
      placeFakeCommand(
        spy,
        ['[ "$1" = "fs" ] && exit 1', WRITE_EMPTY_REPORT].join("\n"),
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
        detail: "betterleaks exited with code 1 without a readable report",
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

    test("fails the scan when betterleaks cannot be started", async () => {
      const head = commit({ "a.txt": "hello\n" });

      const result = await scanner(join(root, "no-such-betterleaks")).scan({
        fullName: FULL_NAME,
        from: start,
        ignoreFrom: start,
        to: head,
        signal: new AbortController().signal,
      });

      expect(result).toEqual({
        kind: "failed",
        detail: "betterleaks could not be started",
      });
    });

    test("fails the scan when betterleaks does not finish in time", async () => {
      const slow = join(root, "slow-betterleaks");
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
        detail: "betterleaks was stopped or did not finish in time",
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
      "removes its temporary folder when betterleaks %s",
      async (_case, script, timeoutMs) => {
        const spy = join(root, "spy-betterleaks");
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
    test("reports an installed betterleaks", async () => {
      expect(await scanner().available()).toBe(true);
    });

    test.each([
      ["an older version", "echo 1.10.1"],
      ["a version that was not checked", "echo 2.1.0"],
      ["a release candidate", "echo 2.0.0-rc.1"],
      ["no version", "true"],
      ["an error", "echo 2.0.3; exit 1"],
    ])(
      "reports a betterleaks that answers %s as missing",
      async (_case, script) => {
        const fake = join(root, "fake-betterleaks");
        placeFakeCommand(fake, script);

        expect(await scanner(fake).available()).toBe(false);
      },
    );

    test("reports a missing betterleaks", async () => {
      expect(await scanner(join(root, "no-such-betterleaks")).available()).toBe(
        false,
      );
    });
  });
});
