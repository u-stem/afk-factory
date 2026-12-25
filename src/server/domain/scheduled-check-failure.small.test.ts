import { describe, expect, test } from "bun:test";

import {
  type CommandEnd,
  judgeCommand,
} from "@/server/domain/scheduled-check-failure";

function exited(exitCode: number, stderr = ""): CommandEnd {
  return { kind: "exited", exitCode, stderr };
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
    ["exits with 1", exited(1, "3 vulnerabilities"), { kind: "failed" }],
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
    ["fails", exited(1), { kind: "failed" }],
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
  ])(
    "does not take a part of another word for a lost network (%s)",
    (stderr) => {
      expect(judgeCommand("command", exited(1, `${stderr}\n`))).toEqual({
        kind: "failed",
      });
    },
  );

  test("looks only at the last 20 lines", () => {
    const judge = (after: number) =>
      judgeCommand("command", exited(1, `ECONNRESET\n${lines(after)}\n`)).kind;

    expect([judge(19), judge(20)]).toEqual(["unverified", "failed"]);
  });
});
