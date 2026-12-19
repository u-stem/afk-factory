import { describe, expect, test } from "bun:test";

import { refusalOf } from "@/cli/service/rejection.test-support";
import {
  commitOfTag,
  fetchRelease,
  type Git,
  readHead,
} from "@/cli/service/update-git";

// git の出力が、想定と違うときの、読み方の確かめ。本物の git は動かさない。

const COMMIT = "ab".repeat(20);

// 引数の先頭の動詞ごとに、答えを決める偽の git。
function fakeGit(
  answers: Readonly<Record<string, { code: number; stdout: string }>>,
): Git {
  return async (args) => answers[args[0] ?? ""];
}

describe("commitOfTag", () => {
  test("does not take an output that is not a commit", async () => {
    const git = fakeGit({ "rev-parse": { code: 0, stdout: "refs/tags/x\n" } });

    expect(await commitOfTag(git, "v1.0.0")).toBeUndefined();
  });
});

describe("readHead", () => {
  test("leaves out the tag when the tags cannot be read", async () => {
    const git = fakeGit({
      "rev-parse": { code: 0, stdout: `${COMMIT}\n` },
      tag: { code: 128, stdout: "" },
      "symbolic-ref": { code: 0, stdout: "main\n" },
    });

    expect((await readHead(git)).tag).toBeUndefined();
  });

  test("takes a detached head when git cannot name the branch", async () => {
    const git = fakeGit({
      "rev-parse": { code: 0, stdout: `${COMMIT}\n` },
      tag: { code: 0, stdout: "v1.0.0\n" },
      "symbolic-ref": { code: 1, stdout: "" },
    });

    expect((await readHead(git)).branch).toBeUndefined();
  });
});

// 取得の呼び出しごとに、答えを順に返す偽の git。数えて、待ちも記録する。
function fetchWorld(
  answers: readonly ({ code: number; stderr?: string } | undefined)[],
) {
  const calls: (readonly string[])[] = [];
  const waits: number[] = [];
  const git: Git = async (args) => {
    calls.push(args);
    const answer = answers[calls.length - 1];
    return answer === undefined
      ? undefined
      : { code: answer.code, stdout: "", stderr: answer.stderr ?? "" };
  };
  const source = {
    url: "https://github.com/example-owner/example-repo.git",
    gh: "/Users/example/bin/gh",
    sleep: async (ms: number) => {
      waits.push(ms);
    },
  };
  return { git, calls, waits, source };
}

describe("fetchRelease", () => {
  test("gives the https url and the gh login to git for this command only", async () => {
    const world = fetchWorld([{ code: 0 }]);
    await fetchRelease(world.git, "/clone", world.source);

    expect(world.calls[0]).toEqual([
      "-c",
      "credential.helper=",
      "-c",
      "credential.helper=!/Users/example/bin/gh auth git-credential",
      "-c",
      "url.https://github.com/example-owner/example-repo.git.insteadOf=https://github.com/example-owner/example-repo.git",
      "-c",
      "core.askPass=",
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      "-c",
      "core.filesRefLockTimeout=5000",
      "fetch",
      "--tags",
      "https://github.com/example-owner/example-repo.git",
      "+refs/heads/main:refs/remotes/origin/main",
    ]);
  });

  test.each([
    [
      "a ref that changed under it",
      "error: cannot lock ref 'refs/remotes/origin/main': is at ab but expected cd",
    ],
    [
      "a lock of a ref that another git holds",
      "fatal: Unable to create '/clone/.git/refs/remotes/origin/main.lock': File exists.",
    ],
  ])("tries again after %s, and then succeeds", async (_name, stderr) => {
    const world = fetchWorld([{ code: 1, stderr }, { code: 0 }]);
    await fetchRelease(world.git, "/clone", world.source);

    expect([world.calls.length, world.waits]).toEqual([2, [500]]);
  });

  test("gives up after 3 attempts at a clash of refs", async () => {
    const clash = { code: 1, stderr: "error: cannot lock ref 'x': is at a" };
    const world = fetchWorld([clash, clash, clash]);
    await refusalOf(fetchRelease(world.git, "/clone", world.source));

    expect(world.calls.length).toBe(3);
  });

  test.each([
    ["the network", "fatal: unable to access 'https://github.com/o/n.git/'"],
    [
      "the login",
      "fatal: Authentication failed for 'https://github.com/o/n.git/'",
    ],
  ])("does not try again after a failure of %s", async (_name, stderr) => {
    const world = fetchWorld([{ code: 128, stderr }]);
    await refusalOf(fetchRelease(world.git, "/clone", world.source));

    expect([world.calls.length, world.waits]).toEqual([1, []]);
  });

  test("asks git for the standard error", async () => {
    const world = fetchWorld([{ code: 0 }]);
    const asked: (boolean | undefined)[] = [];
    await fetchRelease(
      async (args, options) => {
        asked.push(options?.captureStderr);
        return await world.git(args, options);
      },
      "/clone",
      world.source,
    );

    expect(asked).toEqual([true]);
  });

  test("does not try again when the standard error is empty", async () => {
    const world = fetchWorld([{ code: 1 }]);
    await refusalOf(fetchRelease(world.git, "/clone", world.source));

    expect(world.calls.length).toBe(1);
  });

  test("does not try again when git did not finish in time", async () => {
    const world = fetchWorld([undefined]);
    await refusalOf(fetchRelease(world.git, "/clone", world.source));

    expect(world.calls.length).toBe(1);
  });

  test("quotes the credential helper in the command to run by hand", async () => {
    const world = fetchWorld([undefined]);

    expect(
      (await refusalOf(fetchRelease(world.git, "/clone", world.source))).hint,
    ).toContain(
      "  git -C /clone -c credential.helper= -c 'credential.helper=!/Users/example/bin/gh auth git-credential' -c url.https://github.com/example-owner/example-repo.git.insteadOf=https://github.com/example-owner/example-repo.git -c core.askPass= -c gc.auto=0",
    );
  });
});
