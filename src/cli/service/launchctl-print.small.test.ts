import { describe, expect, test } from "bun:test";

import { isNotLoaded, parsePrint } from "@/cli/service/launchctl-print";

// `launchctl print` の出力の見本。書式は文書にない(変わりうる)ので、見本は、手元で見た形を写したもの。
const RUNNING = [
  "gui/501/afk-factory.server = {",
  "\tactive count = 1",
  "\tpath = /Users/example/Library/LaunchAgents/afk-factory.server.plist",
  "\ttype = LaunchAgent",
  "\tstate = running",
  "",
  "\tprogram = /Users/example/bin/bun",
  "\targuments = {",
  "\t\t/Users/example/bin/bun",
  "\t\tsrc/server/main.ts",
  "\t}",
  "",
  "\tenvironment = {",
  "\t\tstate = not-a-field",
  "\t\tpid = 999",
  "\t}",
  "",
  "\tpid = 4242",
  "\timmediate reason = inferred program",
  "\tlast exit code = (never exited)",
  "\tproperties = keepalive | runatload",
  "}",
].join("\n");

const WAITING = [
  "gui/501/afk-factory.server = {",
  "\tstate = waiting",
  "\tlast exit code = 1",
  "}",
].join("\n");

describe("parsePrint", () => {
  test("reads the pid of a running service", () => {
    expect(parsePrint(RUNNING).pid).toBe(4242);
  });

  test("reads a running service as running", () => {
    expect(parsePrint(RUNNING).running).toBe(true);
  });

  test("reads the last exit of a service that never exited", () => {
    expect(parsePrint(RUNNING).lastExit).toBe("(never exited)");
  });

  test("ignores fields of nested sections", () => {
    expect(parsePrint(RUNNING).state).toBe("running");
  });

  test("reads a waiting service as not running", () => {
    expect(parsePrint(WAITING).running).toBe(false);
  });

  test("has no pid when the service waits", () => {
    expect(parsePrint(WAITING).pid).toBeUndefined();
  });

  test("reads the last exit code", () => {
    expect(parsePrint(WAITING).lastExit).toBe("1");
  });

  test("reads the last exit status when the code is absent", () => {
    expect(
      parsePrint("\tstate = waiting\n\tlast exit status = 78").lastExit,
    ).toBe("78");
  });

  test("reads fields indented by spaces", () => {
    expect(parsePrint("    state = running\n    pid = 7").pid).toBe(7);
  });

  test("says running when only the pid is found", () => {
    expect(parsePrint("\tpid = 7").running).toBe(true);
  });

  test("does not know whether it runs when the format is unfamiliar", () => {
    expect(parsePrint("something else entirely").running).toBeUndefined();
  });

  test("does not know the last exit when the format is unfamiliar", () => {
    expect(parsePrint("something else entirely").lastExit).toBeUndefined();
  });

  test("ignores a pid that is not a number", () => {
    expect(parsePrint("\tstate = running\n\tpid = abc").pid).toBeUndefined();
  });

  test("ignores a pid of zero", () => {
    expect(parsePrint("\tstate = running\n\tpid = 0").pid).toBeUndefined();
  });

  test("keeps the first of repeated fields", () => {
    expect(parsePrint("\tstate = running\n\tstate = waiting").state).toBe(
      "running",
    );
  });

  test("reads CRLF lines", () => {
    expect(parsePrint("\tstate = running\r\n\tpid = 5\r\n").pid).toBe(5);
  });
});

describe("isNotLoaded", () => {
  test.each([
    ["exit 113", { code: 113, stdout: "", stderr: "" }],
    [
      "the message of print",
      {
        code: 1,
        stdout: "",
        stderr: 'Could not find service "afk-factory.server" in domain',
      },
    ],
    [
      "the message of bootout",
      { code: 3, stdout: "", stderr: "Boot-out failed: 3: No such process" },
    ],
  ])("recognizes %s", (_case, result) => {
    expect(isNotLoaded(result)).toBe(true);
  });

  test("does not take another failure for it", () => {
    expect(
      isNotLoaded({ code: 1, stdout: "", stderr: "Operation not permitted" }),
    ).toBe(false);
  });

  test("does not take a success for it", () => {
    expect(isNotLoaded({ code: 0, stdout: "", stderr: "" })).toBe(false);
  });
});
