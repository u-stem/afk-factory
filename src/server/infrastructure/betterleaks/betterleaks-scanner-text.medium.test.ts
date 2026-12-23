import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import {
  CANARY_LINE_BYTES,
  commit,
  rawHeader,
  realBetterleaks,
  root,
  scan,
  scanner,
  TOKEN,
  TOKEN_FINGERPRINT,
  TOO_LARGE,
  useScratch,
  writeRawCommit,
} from "@/server/infrastructure/betterleaks/betterleaks-scanner.test-support";
import { joinTexts } from "@/server/infrastructure/betterleaks/text-batch";

useScratch();

describe("createBetterleaksScanner", () => {
  describe("scan of the commit messages and headers", () => {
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

    test("finds a secret in a message despite the .betterleaksignore of the start commit", async () => {
      const from = commit({ ".betterleaksignore": `${TOKEN_FINGERPRINT}\n` });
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

    test("finds a secret in a commit that carries a file signature", async () => {
      // `ustar` が、文の走査の入力の257バイト目に来る。入力を tar とみなして飛ばす道具がある。
      const header = rawHeader();
      const padding = "x".repeat(257 - CANARY_LINE_BYTES - header.length);
      const head = writeRawCommit(`${header}${padding}ustar\ntoken ${TOKEN}\n`);

      expect((await scan(head)).kind).toBe("found");
    });

    test("finds secrets in the first and the last of commits that need several betterleaks runs", async () => {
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
      // コミットを6つ作り、betterleaks を3回起こすので、負荷が高いと、直に流す `bun test` の既定の5秒を超えることがある。
    }, 20_000);

    test("fails the scan when a single commit is larger than one betterleaks run takes", async () => {
      const head = commit({ "a.txt": "a\n" }, `fix\n\n${"-".repeat(70_000)}`);

      expect(await scan(head)).toEqual({
        kind: "failed",
        detail: TOO_LARGE,
      });
    });
  });

  describe("scanText", () => {
    function scanText(
      title: string,
      body: string,
      command = realBetterleaks(),
    ) {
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

    test("finds a secret in a body that carries a file signature", async () => {
      // `ustar` が、文の走査の入力の257バイト目に来る。題の後ろの空の行までが2バイト。
      const title = "t";
      const padding = "x".repeat(257 - CANARY_LINE_BYTES - title.length - 2);

      expect(
        (await scanText(title, `${padding}ustar\ntoken ${TOKEN}`)).kind,
      ).toBe("found");
    });

    test("finds a secret near the end of a one-line body that fills a whole betterleaks run", async () => {
      // 入力がちょうど 64 KiB になる本文。空の行がないので、betterleaks が入力を切れば値を見落とす。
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

    test("fails the scan for a body that betterleaks would read in more than one fragment", async () => {
      // Betterleaks は、125,000バイトの境目で入力を切る。境目をまたぐ値は、見張りの行が両方出ても見落とされる。
      const body = `${"-".repeat(124_900)}${TOKEN}${"-".repeat(30_000)}`;

      expect(await scanText("feat: x", body)).toEqual({
        kind: "failed",
        detail: TOO_LARGE,
      });
    });

    test.each(["betterleaks:allow", "gitleaks:allow"])(
      "finds a secret despite a %s comment",
      async (marker) => {
        expect(
          (await scanText("feat: x", `token ${TOKEN} # ${marker}`)).kind,
        ).toBe("found");
      },
    );

    test("fails the scan when betterleaks cannot be started", async () => {
      expect(
        await scanText("t", "b", join(root, "no-such-betterleaks")),
      ).toEqual({
        kind: "failed",
        detail: "betterleaks could not be started",
      });
    });

    test("removes its temporary folder", async () => {
      const spy = join(root, "spy-betterleaks");
      placeFakeCommand(spy, `pwd -P > "${root}/cwd"`);

      await scanText("t", "b", spy);

      expect(existsSync(readFileSync(join(root, "cwd"), "utf8").trim())).toBe(
        false,
      );
    });
  });
});
