import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { MergeCheckState } from "@/server/domain/post-merge";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const MAX_STDOUT_BYTES = 1_000_000;
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-merge-checks-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

type Answer = {
  readonly json?: unknown;
  readonly exitCode?: number;
  readonly stderr?: string;
};

// 呼ばれた順に、答えを1つずつ出す偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
// 受けた引数は、呼び出しごとに `args-<番号>` へ、ヌル文字で区切って書く。
function fakeGh(answers: readonly Answer[]): string {
  answers.forEach((answer, index) => {
    writeFileSync(
      join(folder, `out-${index + 1}`),
      JSON.stringify(answer.json ?? {}),
    );
    writeFileSync(join(folder, `err-${index + 1}`), answer.stderr ?? "");
    writeFileSync(
      join(folder, `exit-${index + 1}`),
      String(answer.exitCode ?? 0),
    );
  });
  const path = join(folder, "gh");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo "$n" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args-$n"',
      'cat "$dir/out-$n"',
      'cat "$dir/err-$n" >&2',
      'exit "$(cat "$dir/exit-$n")"',
    ].join("\n"),
    { mode: 0o755 },
  );
  return path;
}

function calls(): number {
  return existsSync(join(folder, "count"))
    ? Number(readFileSync(join(folder, "count"), "utf8"))
    : 0;
}

function argsOf(call: number): string[] {
  return readFileSync(join(folder, `args-${call}`), "utf8")
    .split("\0")
    .slice(0, -1);
}

function reader(command: string) {
  return createGhMergeChecks({
    command,
    timeoutMs: TIMEOUT_MS,
    maxStdoutBytes: MAX_STDOUT_BYTES,
  });
}

// 別名 `c0`、`c1`、… に、コミットの答えを並べた答え。
function commits(...nodes: unknown[]) {
  return {
    json: {
      data: {
        repository: Object.fromEntries(
          nodes.map((node, index) => [`c${index}`, node]),
        ),
      },
    },
  };
}

function commit(state: string | null) {
  return {
    __typename: "Commit",
    statusCheckRollup: state === null ? null : { state },
  };
}

describe("readMergeCheckStates", () => {
  test.each<[string, MergeCheckState]>([
    ["SUCCESS", "success"],
    ["FAILURE", "failure"],
    ["ERROR", "failure"],
    ["PENDING", "pending"],
    ["EXPECTED", "pending"],
  ])("reads the rollup state %s as %s", async (printed, expected) => {
    const command = fakeGh([commits(commit(printed))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({ ok: true, value: new Map([[SHA_A, expected]]) });
  });

  test("reads a commit without a rollup as one without checks", async () => {
    const command = fakeGh([commits(commit(null))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({ ok: true, value: new Map([[SHA_A, "none"]]) });
  });

  test("reads several commits in one call", async () => {
    const command = fakeGh([commits(commit("SUCCESS"), commit("FAILURE"))]);

    await reader(command).readMergeCheckStates("acme/web", [SHA_A, SHA_B]);

    expect(calls()).toBe(1);
  });

  test("maps each commit to its own state", async () => {
    const command = fakeGh([commits(commit("SUCCESS"), commit("FAILURE"))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
      SHA_B,
    ]);

    expect(answer).toEqual({
      ok: true,
      value: new Map([
        [SHA_A, "success"],
        [SHA_B, "failure"],
      ]),
    });
  });

  test("passes the repository and the commits as variables with -f", async () => {
    const command = fakeGh([commits(commit("SUCCESS"), commit("SUCCESS"))]);

    await reader(command).readMergeCheckStates("acme/web", [SHA_A, SHA_B]);

    expect(argsOf(1).filter((arg) => /^(owner|name|o\d)=/.test(arg))).toEqual([
      "owner=acme",
      "name=web",
      `o0=${SHA_A}`,
      `o1=${SHA_B}`,
    ]);
  });

  test("does not put the repository or a commit in the query", async () => {
    const command = fakeGh([commits(commit("SUCCESS"))]);

    await reader(command).readMergeCheckStates("acme/web", [SHA_A]);

    expect(
      /acme|web|aaaa/.test(
        argsOf(1).find((arg) => arg.startsWith("query=")) ?? "",
      ),
    ).toBe(false);
  });

  test("asks for the rollup state of each commit by an alias", async () => {
    const command = fakeGh([commits(commit("SUCCESS"), commit("SUCCESS"))]);

    await reader(command).readMergeCheckStates("acme/web", [SHA_A, SHA_B]);

    expect(argsOf(1)).toContain(
      "query=query($owner: String!, $name: String!, $o0: GitObjectID!, $o1: GitObjectID!) { repository(owner: $owner, name: $name) { c0: object(oid: $o0) { __typename ... on Commit { statusCheckRollup { state } } } c1: object(oid: $o1) { __typename ... on Commit { statusCheckRollup { state } } } } }",
    );
  });

  test("reads in batches of 50 commits", async () => {
    const shas = Array.from({ length: 120 }, (_, index) =>
      index.toString(16).padStart(40, "0"),
    );
    const command = fakeGh([commits(), commits(), commits()]);

    await reader(command).readMergeCheckStates("acme/web", shas);

    expect(calls()).toBe(3);
  });

  test("puts the answers of all batches together", async () => {
    const shas = Array.from({ length: 51 }, (_, index) =>
      index.toString(16).padStart(40, "0"),
    );
    const command = fakeGh([
      commits(...shas.slice(0, 50).map(() => commit("SUCCESS"))),
      commits(commit("FAILURE")),
    ]);

    const answer = await reader(command).readMergeCheckStates("acme/web", shas);

    expect(answer.ok && answer.value.size).toBe(51);
  });

  test("does not call gh when there is no commit", async () => {
    const command = fakeGh([]);

    await reader(command).readMergeCheckStates("acme/web", []);

    expect(calls()).toBe(0);
  });

  test("leaves out a commit that GitHub could not find", async () => {
    const command = fakeGh([commits(null, commit("SUCCESS"))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
      SHA_B,
    ]);

    expect(answer.ok && [...answer.value.keys()]).toEqual([SHA_B]);
  });

  test("leaves out an object that is not a commit", async () => {
    const command = fakeGh([commits({ __typename: "Blob" })]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("leaves out a commit with a rollup state that it does not know", async () => {
    const command = fakeGh([commits(commit("SOMETHING_NEW"))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer.ok && answer.value.size).toBe(0);
  });

  test("reads nothing for a repository that GitHub could not read", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: { repository: null },
          errors: [{ type: "NOT_FOUND", path: ["repository"] }],
        },
      },
    ]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({ ok: true, value: new Map() });
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(
      await reader(command).readMergeCheckStates("acme/web", [SHA_A]),
    ).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    ["a name that is not owner/name", "web", [SHA_A]],
    ["a commit that is not a SHA", "acme/web", ["main"]],
  ])("fails for %s", async (_case, fullName, shas) => {
    const command = fakeGh([commits()]);

    expect(await reader(command).readMergeCheckStates(fullName, shas)).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails when gh asks for a login", async () => {
    const command = fakeGh([{ exitCode: 4, stderr: "gh auth login" }]);

    expect(
      await reader(command).readMergeCheckStates("acme/web", [SHA_A]),
    ).toEqual({ ok: false, failure: "gh_unauthenticated" });
  });

  test("fails when GitHub limits the rate", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      },
    ]);

    expect(
      await reader(command).readMergeCheckStates("acme/web", [SHA_A]),
    ).toEqual({ ok: false, failure: "gh_rate_limited" });
  });
});
