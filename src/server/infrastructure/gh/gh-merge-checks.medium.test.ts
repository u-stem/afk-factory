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

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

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
  placeFakeCommand(
    path,
    [
      `dir='${folder}'`,
      'n=$(cat "$dir/count" 2>/dev/null || echo 0)',
      "n=$((n + 1))",
      'echo "$n" > "$dir/count"',
      'printf \'%s\\0\' "$@" > "$dir/args-$n"',
      'cat "$dir/out-$n"',
      'cat "$dir/err-$n" >&2',
      'exit "$(cat "$dir/exit-$n")"',
    ].join("\n"),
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

// チェックの実行1つ。結論がなければ、終わっていない実行。
function run(conclusion: string | null, status = "COMPLETED") {
  return { __typename: "CheckRun", name: "check", status, conclusion };
}

// チェックの実行を、ワークフローの実行1回分のまとまりに入れる。まとまりの結論がなければ、まだ終わっていない。
function inRun(conclusion: string | null, node: ReturnType<typeof run>) {
  return { ...node, checkSuite: { conclusion } };
}

// コミットステータス1つ。
function status(state: string) {
  return { __typename: "StatusContext", context: "ci/legacy", state };
}

// チェックの集まりの状態を持つコミット。`totalCount` を省くと、並べた数。
function commit(
  state: string | null,
  nodes: readonly unknown[] = [],
  totalCount = nodes.length,
) {
  return {
    __typename: "Commit",
    statusCheckRollup:
      state === null ? null : { state, contexts: { totalCount, nodes } },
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

  test.each<[string, readonly unknown[], MergeCheckState]>([
    [
      "only cancelled checks",
      [run("CANCELLED"), run("CANCELLED")],
      "cancelled",
    ],
    [
      "cancelled checks with successful and skipped ones",
      [run("CANCELLED"), run("SUCCESS"), run("SKIPPED"), status("SUCCESS")],
      "cancelled",
    ],
    [
      "a cancelled check and a neutral one",
      [run("CANCELLED"), run("NEUTRAL")],
      "cancelled",
    ],
    [
      "a cancelled check and a failed one",
      [run("CANCELLED"), run("FAILURE")],
      "failure",
    ],
    [
      // 分けた job の結果をまとめる job(`if: always()`)は、取り消された実行の中でも、失敗で終わる。
      "a check that failed in a run that was cancelled as a whole",
      [
        inRun("CANCELLED", run("CANCELLED")),
        inRun("CANCELLED", run("FAILURE")),
      ],
      "cancelled",
    ],
    [
      "a check that failed in a run that failed, next to a cancelled run",
      [inRun("CANCELLED", run("CANCELLED")), inRun("FAILURE", run("FAILURE"))],
      "failure",
    ],
    [
      "a check that failed in a run that is still going",
      [inRun(null, run("CANCELLED")), inRun(null, run("FAILURE"))],
      "failure",
    ],
    [
      "a cancelled check and a timed out one",
      [run("CANCELLED"), run("TIMED_OUT")],
      "failure",
    ],
    [
      "a cancelled check and a failed status",
      [run("CANCELLED"), status("FAILURE")],
      "failure",
    ],
    [
      "a cancelled check and a status in error",
      [run("CANCELLED"), status("ERROR")],
      "failure",
    ],
    [
      "a cancelled check and a conclusion that it does not know",
      [run("CANCELLED"), run("SOMETHING_NEW")],
      "failure",
    ],
    [
      "a cancelled check and a check that has no conclusion although finished",
      [run("CANCELLED"), run(null)],
      "failure",
    ],
    [
      "a cancelled check and a node that it cannot read",
      [run("CANCELLED"), { __typename: "Other" }],
      "failure",
    ],
    [
      "a cancelled check and one that is still running",
      [run("CANCELLED"), run(null, "IN_PROGRESS")],
      "pending",
    ],
    [
      "a cancelled check and a queued one",
      [run("CANCELLED"), run(null, "QUEUED")],
      "pending",
    ],
    [
      "a failed check and one that is still running",
      [run("FAILURE"), run(null, "IN_PROGRESS")],
      "failure",
    ],
    ["no check at all", [], "failure"],
    ["only successful checks", [run("SUCCESS")], "failure"],
  ])("reads a failed rollup with %s as %s", async (_case, nodes, expected) => {
    const command = fakeGh([commits(commit("FAILURE", nodes))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({ ok: true, value: new Map([[SHA_A, expected]]) });
  });

  test("reads an error rollup with only cancelled checks as cancelled", async () => {
    const command = fakeGh([commits(commit("ERROR", [run("CANCELLED")]))]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({
      ok: true,
      value: new Map([[SHA_A, "cancelled"]]),
    });
  });

  test("keeps a failure when it did not read all the checks", async () => {
    const command = fakeGh([
      commits(commit("FAILURE", [run("CANCELLED")], 101)),
    ]);

    const answer = await reader(command).readMergeCheckStates("acme/web", [
      SHA_A,
    ]);

    expect(answer).toEqual({ ok: true, value: new Map([[SHA_A, "failure"]]) });
  });

  test.each(["SUCCESS", "PENDING"])(
    "does not look at the checks of a %s rollup",
    async (printed) => {
      const command = fakeGh([commits(commit(printed, [run("CANCELLED")]))]);

      const answer = await reader(command).readMergeCheckStates("acme/web", [
        SHA_A,
      ]);

      expect(answer).toEqual({
        ok: true,
        value: new Map([
          [SHA_A, printed === "SUCCESS" ? "success" : "pending"],
        ]),
      });
    },
  );

  test.each<[string, MergeCheckState]>([
    ["SUCCESS", "success"],
    ["FAILURE", "failure"],
  ])(
    "keeps the rollup state %s when the checks have a form that it cannot read",
    async (printed, expected) => {
      const command = fakeGh([
        commits({
          __typename: "Commit",
          statusCheckRollup: { state: printed, contexts: { nodes: null } },
        }),
      ]);

      const answer = await reader(command).readMergeCheckStates("acme/web", [
        SHA_A,
      ]);

      expect(answer).toEqual({ ok: true, value: new Map([[SHA_A, expected]]) });
    },
  );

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

  test("asks for the rollup state and the checks of each commit by an alias", async () => {
    const command = fakeGh([commits(commit("SUCCESS"), commit("SUCCESS"))]);

    await reader(command).readMergeCheckStates("acme/web", [SHA_A, SHA_B]);

    const contexts =
      "contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { name status conclusion checkSuite { conclusion } } ... on StatusContext { context state } } }";
    expect(argsOf(1)).toContain(
      `query=query($owner: String!, $name: String!, $o0: GitObjectID!, $o1: GitObjectID!) { repository(owner: $owner, name: $name) { c0: object(oid: $o0) { __typename ... on Commit { statusCheckRollup { state ${contexts} } } } c1: object(oid: $o1) { __typename ... on Commit { statusCheckRollup { state ${contexts} } } } } }`,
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

// 既定のブランチの先頭の答え。`aheadBy` は、含むなら 0。
function head(options: {
  readonly rollup?: ReturnType<typeof commit> | null;
  readonly aheadBy?: number | null;
}) {
  const target = options.rollup ?? commit("SUCCESS");
  return {
    json: {
      data: {
        repository: {
          defaultBranchRef: {
            target,
            compare:
              options.aheadBy === null
                ? null
                : { aheadBy: options.aheadBy ?? 0 },
          },
        },
      },
    },
  };
}

describe("readDefaultBranchHead", () => {
  test.each<[string, ReturnType<typeof commit>, MergeCheckState]>([
    ["a successful rollup", commit("SUCCESS"), "success"],
    ["a failed rollup", commit("FAILURE", [run("FAILURE")]), "failure"],
    [
      "a rollup of cancelled checks",
      commit("FAILURE", [run("CANCELLED")]),
      "cancelled",
    ],
    ["a rollup that has not finished", commit("PENDING"), "pending"],
    ["no rollup", commit(null), "none"],
  ])("reads the state of the head from %s", async (_case, rollup, expected) => {
    const command = fakeGh([head({ rollup })]);

    const answer = await reader(command).readDefaultBranchHead(
      "acme/web",
      SHA_A,
    );

    expect(answer).toEqual({
      ok: true,
      value: { state: expected, containsCommit: true },
    });
  });

  test("says that the head contains the commit when it is not ahead", async () => {
    const command = fakeGh([head({ aheadBy: 0 })]);

    const answer = await reader(command).readDefaultBranchHead(
      "acme/web",
      SHA_A,
    );

    expect(answer.ok && answer.value?.containsCommit).toBe(true);
  });

  test("says that the head does not contain the commit when the commit is ahead", async () => {
    const command = fakeGh([head({ aheadBy: 2 })]);

    const answer = await reader(command).readDefaultBranchHead(
      "acme/web",
      SHA_A,
    );

    expect(answer.ok && answer.value?.containsCommit).toBe(false);
  });

  test("says that the head does not contain the commit when GitHub could not compare", async () => {
    const command = fakeGh([head({ aheadBy: null })]);

    const answer = await reader(command).readDefaultBranchHead(
      "acme/web",
      SHA_A,
    );

    expect(answer.ok && answer.value?.containsCommit).toBe(false);
  });

  test.each([
    [
      "a repository without a default branch",
      { repository: { defaultBranchRef: null } },
    ],
    ["a repository that GitHub could not read", { repository: null }],
    [
      "a head that is not a commit",
      {
        repository: {
          defaultBranchRef: {
            target: { __typename: "Tag" },
            compare: { aheadBy: 0 },
          },
        },
      },
    ],
  ])("answers null for %s", async (_case, data) => {
    const command = fakeGh([{ json: { data } }]);

    expect(
      await reader(command).readDefaultBranchHead("acme/web", SHA_A),
    ).toEqual({ ok: true, value: null });
  });

  test("passes the repository and the commit as variables with -f", async () => {
    const command = fakeGh([head({})]);

    await reader(command).readDefaultBranchHead("acme/web", SHA_A);

    expect(argsOf(1).filter((arg) => /^(owner|name|sha)=/.test(arg))).toEqual([
      "owner=acme",
      "name=web",
      `sha=${SHA_A}`,
    ]);
  });

  test("does not put the repository or the commit in the query", async () => {
    const command = fakeGh([head({})]);

    await reader(command).readDefaultBranchHead("acme/web", SHA_A);

    expect(
      /acme|web|aaaa/.test(
        argsOf(1).find((arg) => arg.startsWith("query=")) ?? "",
      ),
    ).toBe(false);
  });

  test("fails for an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect(
      await reader(command).readDefaultBranchHead("acme/web", SHA_A),
    ).toEqual({ ok: false, failure: "gh_unexpected" });
  });

  test.each([
    ["a name that is not owner/name", "web", SHA_A],
    ["a commit that is not a SHA", "acme/web", "main"],
  ])("fails for %s without calling gh", async (_case, fullName, sha) => {
    const command = fakeGh([head({})]);

    const answer = await reader(command).readDefaultBranchHead(fullName, sha);

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("fails when GitHub limits the rate", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      },
    ]);

    expect(
      await reader(command).readDefaultBranchHead("acme/web", SHA_A),
    ).toEqual({ ok: false, failure: "gh_rate_limited" });
  });
});

describe("readDefaultBranchCi", () => {
  type Step = { readonly name: string; readonly conclusion: string | null };
  const job = (
    conclusion: string | null,
    steps: readonly Step[] | null,
    suite: string | null = conclusion,
  ) => ({
    __typename: "CheckRun",
    name: "check",
    status: conclusion === null ? "IN_PROGRESS" : "COMPLETED",
    conclusion,
    checkSuite: { conclusion: suite },
    steps: steps && { nodes: steps },
  });
  const branch = (
    nodes: readonly unknown[] | null,
    changes: Readonly<Record<string, unknown>> = {},
  ): Answer => ({
    json: {
      data: {
        repository: {
          defaultBranchRef: {
            target: {
              __typename: "Commit",
              oid: SHA_A,
              statusCheckRollup: nodes && {
                contexts: { totalCount: nodes.length, nodes },
              },
              ...changes,
            },
          },
        },
      },
    },
  });
  const read = (answer: Answer, fullName = "acme/web") =>
    reader(fakeGh([answer])).readDefaultBranchCi(fullName);

  const PASSED: Step = { name: "Run bun test", conclusion: "SUCCESS" };
  const FAILED: Step = { name: "Run bun audit", conclusion: "FAILURE" };
  const CANCELLED: Step = { name: "Run bun run e2e", conclusion: "CANCELLED" };

  test.each<[string, readonly unknown[] | null, readonly string[]]>([
    ["a job that failed", [job("FAILURE", [PASSED, FAILED])], [FAILED.name]],
    [
      "a job that failed while another one runs",
      [job("FAILURE", [FAILED], null), job(null, [PASSED])],
      [FAILED.name],
    ],
    ["a job that passed", [job("SUCCESS", [PASSED])], []],
    [
      "a job that passed after a step that may fail",
      [job("SUCCESS", [FAILED])],
      [],
    ],
    ["a job that was cancelled", [job("CANCELLED", [CANCELLED])], []],
    ["a job in a cancelled run", [job("FAILURE", [FAILED], "CANCELLED")], []],
    ["a check run without steps", [job("FAILURE", null)], []],
    [
      "a commit status",
      [{ __typename: "StatusContext", context: "ci", state: "FAILURE" }],
      [],
    ],
    ["no checks", null, []],
  ])("reads the failed steps of %s", async (_case, nodes, failedSteps) => {
    expect(await read(branch(nodes))).toEqual({
      ok: true,
      value: { headSha: SHA_A, failedSteps: [...failedSteps] },
    });
  });

  test.each([
    [
      "a repository without a default branch",
      { json: { data: { repository: { defaultBranchRef: null } } } },
    ],
    [
      "a repository that GitHub could not read",
      { json: { data: { repository: null } } },
    ],
    ["a head that is not a commit", branch(null, { __typename: "Tag" })],
    ["a head whose ID is not a SHA", branch(null, { oid: "main" })],
  ])("answers null for %s", async (_case, answer) => {
    expect(await read(answer)).toEqual({ ok: true, value: null });
  });

  test("passes the repository as variables with -f", async () => {
    await read(branch(null));

    expect(argsOf(1).filter((arg) => /^(owner|name)=/.test(arg))).toEqual([
      "owner=acme",
      "name=web",
    ]);
  });

  test("does not put the repository in the query", async () => {
    await read(branch(null));

    expect(
      /acme|web/.test(argsOf(1).find((arg) => arg.startsWith("query=")) ?? ""),
    ).toBe(false);
  });

  test("fails for an answer in a shape that it does not know", async () => {
    expect(await read({ json: { data: {} } })).toEqual({
      ok: false,
      failure: "gh_unexpected",
    });
  });

  test("fails for a name that is not owner/name without calling gh", async () => {
    const answer = await read(branch(null), "web");

    expect([answer, calls()]).toEqual([
      { ok: false, failure: "gh_unexpected" },
      0,
    ]);
  });

  test("fails when GitHub limits the rate", async () => {
    expect(
      await read({
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      }),
    ).toEqual({ ok: false, failure: "gh_rate_limited" });
  });
});
