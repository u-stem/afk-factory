import { describe, expect, test } from "bun:test";

import {
  isNoDomain,
  isNotLoaded,
  parsePrint,
} from "@/cli/service/launchctl-print";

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

describe("parsePrint runs", () => {
  test("reads how many times the service started", () => {
    expect(parsePrint("\tstate = waiting\n\truns = 3").runs).toBe(3);
  });

  test("does not read runs of a nested block", () => {
    expect(parsePrint("\tenv = {\n\t\truns = 9\n\t}").runs).toBeUndefined();
  });

  test("ignores runs that is not a number", () => {
    expect(parsePrint("\truns = many").runs).toBeUndefined();
  });
});

// 実機の出力の写し。
const REAL_NOT_FOUND = {
  code: 113,
  stdout: "Bad request.\n",
  stderr:
    'Could not find service "afk-factory.server" in domain for user gui: 501\n',
};
const REAL_NO_DOMAIN = {
  code: 112,
  stdout: "Bad request.\n",
  stderr: "Could not find domain for user gui: 99999\n",
};

describe("isNotLoaded", () => {
  test("recognizes the answer of a service that is not loaded", () => {
    expect(isNotLoaded(REAL_NOT_FOUND)).toBe(true);
  });

  test("recognizes exit 113 by itself", () => {
    expect(isNotLoaded({ code: 113, stdout: "", stderr: "" })).toBe(true);
  });

  test("recognizes the message by itself", () => {
    expect(
      isNotLoaded({
        code: 1,
        stdout: "",
        stderr: 'Could not find service "x" in domain',
      }),
    ).toBe(true);
  });

  test("does not take a missing domain for it", () => {
    expect(isNotLoaded(REAL_NO_DOMAIN)).toBe(false);
  });

  test("does not take a different failure for it", () => {
    expect(
      isNotLoaded({
        code: 3,
        stdout: "",
        stderr: "Boot-out failed: 3: No such process",
      }),
    ).toBe(false);
  });

  test("does not take a success for it", () => {
    expect(isNotLoaded({ code: 0, stdout: "", stderr: "" })).toBe(false);
  });

  test("does not take a success that quotes the message for it", () => {
    expect(
      isNotLoaded({ code: 0, stdout: "Could not find service", stderr: "" }),
    ).toBe(false);
  });
});

describe("isNoDomain", () => {
  test("recognizes the answer for a missing domain", () => {
    expect(isNoDomain(REAL_NO_DOMAIN)).toBe(true);
  });

  test("recognizes exit 112 by itself", () => {
    expect(isNoDomain({ code: 112, stdout: "", stderr: "" })).toBe(true);
  });

  test("recognizes the message by itself", () => {
    expect(
      isNoDomain({
        code: 1,
        stdout: "",
        stderr: "Could not find domain for user",
      }),
    ).toBe(true);
  });

  test("does not take a missing service for it", () => {
    expect(isNoDomain(REAL_NOT_FOUND)).toBe(false);
  });

  test("does not take a success for it", () => {
    expect(
      isNoDomain({ code: 0, stdout: "Could not find domain", stderr: "" }),
    ).toBe(false);
  });
});

// 実機で捕まえた `print` の、書式の写し(捨てのラベル。ほかの欄は省いた)。
// 動いている job の、起動の1.5秒後。入れ子の欄は、タブ2つの字下げで、`state` を繰り返す。
const CAPTURED_RUNNING = [
  "gui/501/afk-factory.test = {",
  "\tactive count = 1",
  "\tstate = running",
  "\truns = 1",
  "\tpid = 6081",
  "\tlast exit code = (never exited)",
  "\tevent triggers = {",
  "\t\tstate = nested",
  "\t}",
  "}",
].join("\n");

// すぐに終わる job が、KeepAlive と ThrottleInterval 30 で、再び起こされるのを待っているところ。
const CAPTURED_LOOP_FIRST = [
  "gui/501/afk-factory.test = {",
  "\tstate = spawn scheduled",
  "\truns = 1",
  "\tlast exit code = 1",
  "}",
].join("\n");
const CAPTURED_LOOP_LATER = CAPTURED_LOOP_FIRST.replace("runs = 1", "runs = 2");

// サーバーが、ほかのサーバーが DB を使っていたために、終了コード 75 で終わった job。
// 終了コードの書式は、実機で見た終了コード 1 の形(`last exit code = 1`)と同じである。
const CAPTURED_EXITED_FOR_DATA = CAPTURED_LOOP_LATER.replace(
  "last exit code = 1",
  "last exit code = 75",
);

describe("parsePrint of a job that ended because another server used the database", () => {
  test("reads the exit code 75 as a bare number", () => {
    expect(parsePrint(CAPTURED_EXITED_FOR_DATA).lastExit).toBe("75");
  });

  test("reads it as a job that does not run", () => {
    expect(parsePrint(CAPTURED_EXITED_FOR_DATA).running).toBe(false);
  });
});

describe("parsePrint of what launchd printed on a real Mac", () => {
  test("reads a running job", () => {
    expect(parsePrint(CAPTURED_RUNNING)).toEqual({
      state: "running",
      pid: 6081,
      runs: 1,
      running: true,
      lastExit: "(never exited)",
    });
  });

  test("reads a job that exited and waits to be spawned again as not running", () => {
    expect(parsePrint(CAPTURED_LOOP_FIRST)).toEqual({
      state: "spawn scheduled",
      pid: undefined,
      runs: 1,
      running: false,
      lastExit: "1",
    });
  });

  test("sees the runs grow in a crash loop", () => {
    expect(parsePrint(CAPTURED_LOOP_LATER).runs).toBe(2);
  });
});
