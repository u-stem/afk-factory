import { describe, expect, test } from "bun:test";

import {
  checkOutputOf,
  type CommandEnd,
  comparableProblem,
  judgeCommand,
} from "@/server/domain/scheduled-check-failure";

function exited(exitCode: number, stderr = ""): CommandEnd {
  return { kind: "exited", exitCode, stdout: "out", stderr };
}

const lines = (count: number) => "other line\n".repeat(count);

describe("judgeCommand", () => {
  test.each<[string, CommandEnd, ReturnType<typeof judgeCommand>]>([
    ["exits with 0", exited(0), { kind: "passed" }],
    [
      "exits with 0 after words of the network",
      exited(0, "ECONNRESET, trying again"),
      { kind: "passed" },
    ],
    ["exits with 75", exited(75), { kind: "unverified" }],
    [
      "exits with 1",
      exited(1, "3 vulnerabilities"),
      {
        kind: "failed",
        failure: { exitCode: 1, stdout: "out", stderr: "3 vulnerabilities" },
      },
    ],
    [
      "exits with 126",
      exited(126),
      { kind: "cannot_run", reason: "not_started" },
    ],
    [
      "exits with 127, whatever it says",
      exited(127, "ECONNREFUSED"),
      { kind: "cannot_run", reason: "not_started" },
    ],
    [
      "does not start",
      { kind: "not_started" },
      { kind: "cannot_run", reason: "not_started" },
    ],
    [
      "does not finish",
      { kind: "timed_out" },
      { kind: "cannot_run", reason: "timed_out" },
    ],
    [
      "should get a login of gh that cannot be read",
      { kind: "no_gh_login" },
      { kind: "cannot_run", reason: "gh_login_failed" },
    ],
  ])("judges a command that %s", (_case, end, expected) => {
    expect(judgeCommand("command", end)).toEqual(expected);
  });

  test.each<[string, CommandEnd, ReturnType<typeof judgeCommand>]>([
    [
      "is not found",
      exited(127),
      { kind: "cannot_run", reason: "setup_failed" },
    ],
    [
      "does not finish",
      { kind: "timed_out" },
      { kind: "cannot_run", reason: "timed_out" },
    ],
    ["says that it is offline", exited(75), { kind: "unverified" }],
    [
      "fails",
      exited(1),
      { kind: "failed", failure: { exitCode: 1, stdout: "out", stderr: "" } },
    ],
  ])("judges a setup that %s", (_case, end, expected) => {
    expect(judgeCommand("setup", end)).toEqual(expected);
  });

  test.each([
    // 上の2つは、Bun 1.5.0 の `bun audit` の出力の写し。
    "error: POST http://127.0.0.1:1/-/npm/v1/security/advisories/bulk - ConnectionRefused",
    "error: POST http://registry.invalid/-/npm/v1/security/advisories/bulk - DNSResolveFailed",
    "FailedToOpenSocket: Was there a typo in the url or port?",
    "connect ECONNREFUSED 127.0.0.1:443",
    "read ECONNRESET",
    "getaddrinfo ENOTFOUND registry.npmjs.org",
    "getaddrinfo EAI_AGAIN registry.npmjs.org",
    "connect ETIMEDOUT 104.16.0.1:443",
    "connect ENETUNREACH 104.16.0.1:443",
    "connect EHOSTUNREACH 104.16.0.1:443",
    "fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
    "error connecting to api.github.com",
    "ssh: connect to host github.com port 22: Network is unreachable",
    "net/http: TLS handshake timeout",
    "read tcp 10.0.0.2:5000->10.0.0.3:443: i/o timeout",
    "curl: (7) Failed to connect to 127.0.0.1 port 1 after 0 ms: Could not connect to server",
    "fatal: unable to connect to 127.0.0.1:\n127.0.0.1[0: 127.0.0.1]: errno=Connection refused",
    "dial tcp 127.0.0.1:1: connect: connection refused",
    "dial tcp: lookup registry.invalid: no such host",
    "read tcp 10.0.0.2:5000->10.0.0.3:443: read: connection reset by peer",
    "gh: HTTP 502",
    "gh: Server Error (HTTP 503)",
    "gh: Too Many Requests (HTTP 429)",
    "HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)",
    "HTTP 503 (https://api.github.com/graphql)",
    "failed to get runs: HTTP 429: Too Many Requests (https://api.github.com/repos/a/b/actions/runs)",
    // 下の4つは、503 か 429 を返すサーバーへ、Bun 1.5.0 と git をつないだ出力の写し。
    "error: POST http://localhost:64838/-/npm/v1/security/advisories/bulk - 503",
    "error: POST http://localhost:64857/-/npm/v1/security/advisories/bulk - 429",
    "error: GET http://localhost:64838/hono - 503\nerror: hono@4.9.6 failed to resolve",
    "remote: x\nfatal: unable to access 'http://localhost:64857/a.git/': The requested URL returned error: 429",
    "npm error code E503",
    // npm 11.21.3 のコードから組み立てた、`npm audit` の出力。
    "npm warn audit 503 Service Unavailable - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick\nnpm error audit endpoint returned an error",
    // 色を強いる環境変数があるとき。
    "\u001B[31merror\u001B[0m: POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 502",
  ])("takes the words for a lost network (%s)", (stderr) => {
    expect(judgeCommand("command", exited(1, `${stderr}\n`))).toEqual({
      kind: "unverified",
    });
  });

  test.each([
    "ModuleNotFoundError: No module named 'x'",
    "FileNotFoundError: [Errno 2] No such file or directory: 'x'",
    "WriteTimedOut",
    "expected 200, but got HTTP 502",
    "gh: Not Found (HTTP 404)",
    "HTTP 404: Not Found (https://api.github.com/repos/a/b)",
    "error: POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 404",
    "npm error code E404",
    "npm warn audit 404 Not Found - POST https://registry.npmjs.org/-/npm/v1/security/audits/quick\nnpm error audit endpoint returned an error",
    // 権限が足りないときも返り、流し直しても直らない。
    "error: POST https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 403",
    "gh: Forbidden (HTTP 403)",
    // 点検の対象のサービスが返した誤りかもしれない。
    "curl: (22) The requested URL returned error: 503",
    // コマンドが、自分の試験の失敗として書く番号。
    "expected 200, got HTTP 502: Bad Gateway (https://api.github.com/graphql)",
    "HTTP 502: Bad Gateway (https://app.example.com/health)",
    "(fail) error: GET https://app.example.com/health - 503",
    "error: GET https://app.example.com/health - 503 is not 200",
  ])("does not take other words for a lost network (%s)", (stderr) => {
    expect(judgeCommand("command", exited(1, `${stderr}\n`)).kind).toBe(
      "failed",
    );
  });

  test("looks only at the last 20 lines", () => {
    const judge = (after: number) =>
      judgeCommand("command", exited(1, `ECONNRESET\n${lines(after)}\n`)).kind;

    expect([judge(19), judge(20)]).toEqual(["unverified", "failed"]);
  });
});

const FOLDER = { path: "/runs/run-1/worktree", attemptId: "run-1" };

function outputOf(stdout: string, stderr = ""): string {
  return checkOutputOf({ exitCode: 1, stdout, stderr }, FOLDER);
}

describe("checkOutputOf", () => {
  test("puts the standard error after the standard output", () => {
    expect(outputOf("\none\n\n", "two\n")).toBe("one\ntwo");
    expect(outputOf("", "two")).toBe("two");
    expect(outputOf("\n", "")).toBe("");
  });

  test("leaves out the marks of a terminal and characters that cannot be seen", () => {
    expect(
      outputOf(
        "\u001B[1;31mred\u001B[0m \u001B]8;;https://a.test\u0007link\u001B]8;;\u001B\\ \u009B2Kend\u0000\u202E",
      ),
    ).toBe("red link end");
  });

  test("does not lose the next line to a mark that was cut", () => {
    expect(outputOf("\u001B]0;title\nnext")).toBe("next");
  });

  test("leaves out the folder and the ID of the round", () => {
    expect(
      outputOf("/runs/run-1/worktree/src/a.ts: bad\non afk-check/run-1"),
    ).toBe("./src/a.ts: bad\non afk-check/");
  });
});

describe("comparableProblem", () => {
  const compare = (
    first: string,
    second = first,
    codes: readonly [number, number] = [1, 1],
  ) =>
    comparableProblem(
      { exitCode: codes[0], output: first },
      { exitCode: codes[1], output: second },
    );

  test.each([
    ["2026-12-02 09:00:00 bad", "2026-12-03 09:00:01 bad"],
    ["[2026-12-02T09:00:00.123Z] bad", "[2026-12-03T10:11:12.4Z] bad"],
    ["2026/12/02, 9:00 bad", "2026/12/03, 19:30 bad"],
    ["Wed, 02 Dec 2026 09:00:00 bad", "Thu, 03 Dec 2026 09:00:01 bad"],
    ["Dec 2 09:00:00 bad", "Dec 13 09:00:01 bad"],
    ["December 2, 2026 bad", "January 13, 2027 bad"],
    ["2 Sept. 2026 bad", "13 Oct. 2026 bad"],
    ["Thur, 3 Dec 2026 bad", "Tues, 8 Dec 2026 bad"],
    ["9:00:00 bad", "19:01:02 bad"],
    ["bad (12ms)", "bad (1.25 s)"],
    ["Ran 3 tests in 1m 2s", "Ran 3 tests in 59.1s"],
    ["bad\nother", "other\nbad"],
  ])("takes %p and %p for the same problem", (one, other) => {
    expect(compare(one)).toBe(compare(other));
  });

  test.each([
    ["src/a.ts:12:30 bad", "src/a.ts:12:31 bad"],
    ["2 vulnerabilities", "3 vulnerabilities"],
    ["hono 4.9.6", "hono 4.9.7"],
    ["GHSA-1", "GHSA-2"],
    // 月か曜日の略称で始まる、ふつうの語。
    ["Marked 3 packages as vulnerable", "Marked 4 packages as vulnerable"],
    ["Decoding 3 files failed", "Decoding 4 files failed"],
    ["3 Separate failures", "4 Separate failures"],
    ["Monitor Dec 2", "Sunset Dec 2"],
    // 場所も名前も件数も出さない行は、出た回数だけが、増えたことを示す。
    [
      "trailing whitespace\nfailed",
      "trailing whitespace\ntrailing whitespace\nfailed",
    ],
    ["bad (1ms)\nfailed", "bad (1ms)\nbad (2ms)\nfailed"],
  ])("tells %p from %p", (one, other) => {
    expect(compare(one)).not.toBe(compare(other));
  });

  test("uses only the lines that came out both times", () => {
    expect(compare("bad\ntmp-1", "bad\ntmp-2")).toBe(compare("bad"));
  });

  test("counts a line as often as it came out in both runs", () => {
    const twice = compare("bad\nbad\nother");

    expect(compare("bad\nbad\nbad\nother", "bad\nother\nbad")).toBe(twice);
    expect(compare("bad\nother\nbad", "bad\nbad\nbad\nother")).toBe(twice);
  });

  test("counts every line of the second output when no line came out twice", () => {
    expect(compare("tmp-1", "bad\nbad")).toBe(compare("bad\nbad"));
    expect(compare("tmp-1", "bad\nbad")).not.toBe(compare("bad"));
  });

  test("does not count empty lines", () => {
    expect(compare("bad\n\n\n12ms\nother")).toBe(compare("bad\nother"));
  });

  test("does not take an empty line for a line that came out twice", () => {
    expect(compare("tmp-1\n\na", "tmp-2\n\nb")).toBe(compare("tmp-2\nb"));
  });

  test("uses the whole second output when no line came out twice", () => {
    expect(compare("tmp-1", "tmp-2")).toBe(compare("tmp-2"));
    expect(compare("tmp-1", "tmp-2")).not.toBe(compare("tmp-1"));
  });

  test("tells the exit codes apart, but not their order", () => {
    expect(compare("bad", "bad", [1, 2])).toBe(compare("bad", "bad", [2, 1]));
    expect(compare("bad", "bad", [1, 2])).not.toBe(compare("bad"));
  });

  test.each(["1", "1,", "9:", " ", "1h", "Dec ", "\u001B[", "2026-12-02 "])(
    "ends soon on a long line of %p",
    (part) => {
      const output = part.repeat(200_000);
      const startedAt = performance.now();

      compare(outputOf(output));

      expect(performance.now() - startedAt).toBeLessThan(3_000);
    },
  );
});
