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

import type {
  PullRequestHost,
  PullRequestMergeable,
} from "@/server/application/ports/pull-request-host";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createGhPullRequestStates } from "@/server/infrastructure/gh/gh-pull-request-states";

// テストの上限。負荷の下でも、すぐ終わる偽の gh が、何回も呼ばれて間に合う長さにする。
const TIMEOUT_MS = 5000;
const SHA = "a".repeat(40);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-pull-request-states-"));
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

function rawReader(
  command: string,
  timeoutMs = TIMEOUT_MS,
  onUnread?: (failure: string) => void,
): PullRequestHost["states"] {
  return createGhPullRequestStates({
    command,
    env: { PATH: process.env.PATH ?? "" },
    timeoutMs,
    onUnread,
  });
}

// 読めた番号の写しだけを返す読み手。回数の上限に当たったかは、`rawReader` で見る。
function reader(command: string) {
  const read = rawReader(command);
  return async (fullName: string, numbers: readonly number[]) =>
    (await read(fullName, numbers)).states;
}

// 別名 `p0`、`p1`、… に、PR の答えを並べた答え。
function pulls(...nodes: unknown[]) {
  return {
    json: {
      data: {
        repository: Object.fromEntries(
          nodes.map((node, index) => [`p${index}`, node]),
        ),
      },
    },
  };
}

const OPEN = {
  state: "OPEN",
  mergeable: "MERGEABLE",
  baseRefName: "main",
  headRefOid: SHA,
  reviewDecision: "APPROVED",
  autoMergeRequest: { enabledAt: "2026-12-10T00:00:00Z" },
  mergeCommit: null,
};

const RUN_SUCCESS = {
  __typename: "CheckRun",
  name: "test",
  status: "COMPLETED",
  conclusion: "SUCCESS",
};
const RUN_FAILURE = { ...RUN_SUCCESS, name: "lint", conclusion: "FAILURE" };
const RUN_IN_PROGRESS = {
  __typename: "CheckRun",
  name: "e2e",
  status: "IN_PROGRESS",
  conclusion: null,
};
const RUN_QUEUED = { ...RUN_IN_PROGRESS, status: "QUEUED" };
const STATUS_ERROR = {
  __typename: "StatusContext",
  context: "deploy",
  state: "ERROR",
};
const STATUS_PENDING = {
  ...STATUS_ERROR,
  context: "preview",
  state: "PENDING",
};
const STATUS_EXPECTED = {
  ...STATUS_ERROR,
  context: "required",
  state: "EXPECTED",
};

// チェックの集まり。`totalCount` を省けば、並べたチェックの数にする。
function rollupOf(
  state: string,
  nodes: readonly unknown[],
  totalCount = nodes.length,
) {
  return { state, contexts: { totalCount, nodes } };
}

// 先頭のコミットに、チェックの集まりを付けた、開いている PR。
function withHeadRollup(rollup: unknown) {
  return {
    ...OPEN,
    commits: { nodes: [{ commit: { oid: SHA, statusCheckRollup: rollup } }] },
  };
}

describe("states", () => {
  test("reads an open pull request in the same shape as the single read", async () => {
    const command = fakeGh([pulls(OPEN)]);

    expect(await reader(command)("acme/web", [7])).toEqual(
      new Map([
        [
          7,
          {
            state: "open",
            mergeable: "mergeable",
            baseRefName: "main",
            headSha: SHA,
            approved: true,
            autoMerge: true,
          },
        ],
      ]),
    );
  });

  test.each<[string, PullRequestMergeable]>([
    ["MERGEABLE", "mergeable"],
    ["CONFLICTING", "conflicting"],
    ["UNKNOWN", "unknown"],
  ])("reads the mergeable word %s as %s", async (printed, expected) => {
    const command = fakeGh([pulls({ ...OPEN, mergeable: printed })]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(read?.state === "open" ? read.mergeable : undefined).toBe(expected);
  });

  // 先頭のコミットの CI の進み具合は、チェックを1つずつ見て決める。
  test.each<[string, unknown, string]>([
    ["no rollup", null, "none"],
    ["a pending rollup", rollupOf("PENDING", [RUN_SUCCESS]), "running"],
    ["a finished success", rollupOf("SUCCESS", [RUN_SUCCESS]), "finished"],
    [
      "a failure with another check running",
      rollupOf("FAILURE", [RUN_FAILURE, RUN_IN_PROGRESS]),
      "running",
    ],
    [
      "a failure with another check queued",
      rollupOf("FAILURE", [RUN_FAILURE, RUN_QUEUED]),
      "running",
    ],
    [
      "an error with a status still pending",
      rollupOf("ERROR", [STATUS_ERROR, STATUS_PENDING]),
      "running",
    ],
    [
      "a failure after all checks finished",
      rollupOf("FAILURE", [RUN_FAILURE, RUN_SUCCESS]),
      "finished",
    ],
    ["an expected status not yet reported", rollupOf("EXPECTED", []), "none"],
    // 必須のステータスが、まだ報告されていないときは、ほかが終わっていても、猶予の後まで終わったとみなさない。
    [
      "an expected status with the other checks finished",
      rollupOf("EXPECTED", [RUN_SUCCESS]),
      "none",
    ],
    [
      "an expected status context alone",
      rollupOf("PENDING", [STATUS_EXPECTED]),
      "running",
    ],
    [
      "an expected status context with the rollup expected",
      rollupOf("EXPECTED", [STATUS_EXPECTED]),
      "none",
    ],
    [
      "an expected status context beside a failure",
      rollupOf("FAILURE", [RUN_FAILURE, STATUS_EXPECTED]),
      "none",
    ],
    [
      "an expected status with another check running",
      rollupOf("EXPECTED", [RUN_IN_PROGRESS]),
      "running",
    ],
    [
      "checks left out by the count limit",
      rollupOf("SUCCESS", [RUN_SUCCESS], 101),
      "finished",
    ],
    // 集まりが失敗なら、読まなかったチェックが動いていても、見分けられないので待たない。
    [
      "a failure with checks left out by the count limit",
      rollupOf("FAILURE", [RUN_FAILURE], 101),
      "finished",
    ],
    [
      "a pending rollup with checks left out by the count limit",
      rollupOf("PENDING", [RUN_SUCCESS], 101),
      "running",
    ],
  ])("reads %s on the head as %s", async (_, rollup, expected) => {
    const command = fakeGh([pulls(withHeadRollup(rollup))]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(read?.state === "open" ? read.ci : "closed").toBe(expected);
  });

  test.each<[string, unknown, true | undefined]>([
    ["a failure", rollupOf("FAILURE", [RUN_FAILURE, RUN_SUCCESS]), true],
    ["a success", rollupOf("SUCCESS", [RUN_SUCCESS]), undefined],
    ["no checks", null, undefined],
    [
      "a failure in a canceled run",
      rollupOf("FAILURE", [
        { ...RUN_FAILURE, checkSuite: { conclusion: "CANCELLED" } },
      ]),
      undefined,
    ],
    [
      "a failure among the checks that were left out",
      rollupOf("FAILURE", [RUN_SUCCESS], 101),
      true,
    ],
    [
      "an error among the checks that were left out",
      rollupOf("ERROR", [RUN_SUCCESS], 101),
      true,
    ],
    [
      "a success with checks left out",
      rollupOf("SUCCESS", [RUN_SUCCESS], 101),
      undefined,
    ],
  ])("tells whether the CI failed for %s", async (_, rollup, expected) => {
    const command = fakeGh([pulls(withHeadRollup(rollup))]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(read?.state === "open" ? read.ciFailed : "closed").toBe(expected);
  });

  test.each<[string, readonly unknown[], string | undefined]>([
    [
      "the newest of the failures",
      [
        { ...RUN_FAILURE, completedAt: "2026-12-10T00:00:00Z" },
        { ...RUN_FAILURE, completedAt: "2026-12-10T00:02:00Z" },
        { ...STATUS_ERROR, createdAt: "2026-12-10T00:01:00Z" },
        { ...RUN_SUCCESS, completedAt: "2026-12-10T00:09:00Z" },
      ],
      "2026-12-10T00:02:00.000Z",
    ],
    [
      "a commit status",
      [{ ...STATUS_ERROR, createdAt: "2026-12-10T00:01:00Z" }],
      "2026-12-10T00:01:00.000Z",
    ],
    ["a failure without a time", [RUN_FAILURE, STATUS_ERROR], undefined],
    [
      "a failure in a canceled run beside another",
      [
        { ...RUN_FAILURE, completedAt: "2026-12-10T00:00:00Z" },
        {
          ...RUN_FAILURE,
          completedAt: "2026-12-10T00:02:00Z",
          checkSuite: { conclusion: "CANCELLED" },
        },
      ],
      "2026-12-10T00:00:00.000Z",
    ],
  ])("reads when the CI failed from %s", async (_, nodes, expected) => {
    const command = fakeGh([pulls(withHeadRollup(rollupOf("FAILURE", nodes)))]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(
      read?.state === "open" ? read.ciFailedAt?.toISOString() : "closed",
    ).toBe(expected);
  });

  // `afktory wait` が読む「確かめられる PR」は、`PullRequestCi` の `finishedHead` で決まる。
  test("does not make a pull request checkable while another check runs after one failed", async () => {
    const command = fakeGh([
      pulls(
        withHeadRollup(rollupOf("FAILURE", [RUN_FAILURE, RUN_IN_PROGRESS])),
      ),
    ]);
    const ci = createPullRequestCi(() => 0);

    const read = (await reader(command)("acme/web", [7])).get(7);
    if (read?.state === "open" && read.headSha !== null) {
      ci.set("run-1", read.headSha, read.ci);
    }

    expect(read?.state === "open" ? read.headSha : null).toBe(SHA);
    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("makes a pull request checkable once all checks finished with one failed", async () => {
    const command = fakeGh([
      pulls(withHeadRollup(rollupOf("FAILURE", [RUN_FAILURE, RUN_SUCCESS]))),
    ]);
    const ci = createPullRequestCi(() => 0);

    const read = (await reader(command)("acme/web", [7])).get(7);
    if (read?.state === "open" && read.headSha !== null) {
      ci.set("run-1", read.headSha, read.ci);
    }

    expect(ci.finishedHead("run-1")).toBe(SHA);
  });

  test("does not make a pull request checkable before a required status is reported", async () => {
    const command = fakeGh([
      pulls(withHeadRollup(rollupOf("EXPECTED", [RUN_SUCCESS]))),
    ]);
    const ci = createPullRequestCi(() => 0);

    const read = (await reader(command)("acme/web", [7])).get(7);
    if (read?.state === "open" && read.headSha !== null) {
      ci.set("run-1", read.headSha, read.ci);
    }

    expect(read?.state === "open" ? read.headSha : null).toBe(SHA);
    expect(ci.finishedHead("run-1")).toBeUndefined();
  });

  test("does not read the CI of a check rollup in a shape that it does not know", async () => {
    const command = fakeGh([pulls(withHeadRollup({ state: "SUCCESS" }))]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(read?.state).toBe("open");
    expect(read?.state === "open" ? read.ci : "closed").toBeUndefined();
  });

  test("does not read the checks of a commit that is not the head", async () => {
    const command = fakeGh([
      pulls({
        ...OPEN,
        commits: {
          nodes: [
            {
              commit: {
                oid: "b".repeat(40),
                statusCheckRollup: rollupOf("SUCCESS", [RUN_SUCCESS]),
              },
            },
          ],
        },
      }),
    ]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(read?.state === "open" ? read.ci : "closed").toBeUndefined();
  });

  // GraphQL は、レビューが要らないか、まだないときの判定を null で返す。gh の JSON の空の文字列と同じく、承認でないものとして読む。
  test("reads a review decision that is null as not approved", async () => {
    const command = fakeGh([
      pulls({ ...OPEN, reviewDecision: null, autoMergeRequest: null }),
    ]);

    const read = (await reader(command)("acme/web", [7])).get(7);

    expect(
      read?.state === "open" ? [read.approved, read.autoMerge] : undefined,
    ).toEqual([false, false]);
  });

  test("reads a merged pull request with the merge commit", async () => {
    const command = fakeGh([
      pulls({ ...OPEN, state: "MERGED", mergeCommit: { oid: SHA } }),
    ]);

    expect((await reader(command)("acme/web", [7])).get(7)).toEqual({
      state: "merged",
      mergeCommitSha: SHA,
    });
  });

  test("reads a merged pull request without a merge commit that it can read", async () => {
    const command = fakeGh([
      pulls({ ...OPEN, state: "MERGED", mergeCommit: null }),
    ]);

    expect((await reader(command)("acme/web", [7])).get(7)).toEqual({
      state: "merged",
    });
  });

  test("reads a closed pull request", async () => {
    const command = fakeGh([pulls({ ...OPEN, state: "CLOSED" })]);

    expect((await reader(command)("acme/web", [7])).get(7)).toEqual({
      state: "closed",
    });
  });

  test("reads several pull requests in one call", async () => {
    const command = fakeGh([pulls(OPEN, { ...OPEN, state: "CLOSED" })]);

    await reader(command)("acme/web", [7, 8]);

    expect(calls()).toBe(1);
  });

  test("maps each number to its own state", async () => {
    const command = fakeGh([
      pulls({ ...OPEN, state: "CLOSED" }, { ...OPEN, state: "MERGED" }),
    ]);

    const answer = await reader(command)("acme/web", [7, 8]);

    expect(
      [...answer].map(([number, status]) => [number, status.state]),
    ).toEqual([
      [7, "closed"],
      [8, "merged"],
    ]);
  });

  test("passes the repository and the numbers as variables", async () => {
    const command = fakeGh([pulls(OPEN, OPEN)]);

    await reader(command)("acme/web", [7, 8]);

    expect(argsOf(1).filter((arg) => /^(owner|name|n\d)=/.test(arg))).toEqual([
      "owner=acme",
      "name=web",
      "n0=7",
      "n1=8",
    ]);
  });

  test("does not put the repository or a number in the query", async () => {
    const command = fakeGh([pulls(OPEN)]);

    await reader(command)("acme/web", [7]);

    expect(
      /acme|web|\b7\b/.test(
        argsOf(1).find((arg) => arg.startsWith("query=")) ?? "",
      ),
    ).toBe(false);
  });

  test("asks for the fields of the single read by an alias", async () => {
    const command = fakeGh([pulls(OPEN, OPEN)]);

    await reader(command)("acme/web", [7, 8]);

    expect(argsOf(1)).toContain(
      "query=query($owner: String!, $name: String!, $n0: Int!, $n1: Int!) { repository(owner: $owner, name: $name) { p0: pullRequest(number: $n0) { state mergeable baseRefName headRefOid reviewDecision autoMergeRequest { enabledAt } mergeCommit { oid } commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { completedAt name status conclusion checkSuite { conclusion } } ... on StatusContext { createdAt context state } } } } } } } } p1: pullRequest(number: $n1) { state mergeable baseRefName headRefOid reviewDecision autoMergeRequest { enabledAt } mergeCommit { oid } commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { completedAt name status conclusion checkSuite { conclusion } } ... on StatusContext { createdAt context state } } } } } } } } } }",
    );
  });

  test("reads in batches of 50 pull requests", async () => {
    const numbers = Array.from({ length: 120 }, (_, index) => index + 1);
    const command = fakeGh([pulls(), pulls(), pulls()]);

    await reader(command)("acme/web", numbers);

    expect(calls()).toBe(3);
  });

  test("puts the answers of all batches together", async () => {
    const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
    const command = fakeGh([
      pulls(...numbers.slice(0, 50).map(() => OPEN)),
      pulls({ ...OPEN, state: "CLOSED" }),
    ]);

    expect((await reader(command)("acme/web", numbers)).size).toBe(51);
  });

  test("does not call gh when there is no number", async () => {
    const command = fakeGh([]);

    await reader(command)("acme/web", []);

    expect(calls()).toBe(0);
  });

  // 引けない番号は、答えに null と NOT_FOUND の誤りが付く。ほかの番号の答えは、そのまま読む。
  test("leaves out a number that GitHub could not resolve and keeps the others", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        stderr: "gh: Could not resolve to a PullRequest",
        json: {
          data: { repository: { p0: null, p1: { ...OPEN, state: "CLOSED" } } },
          errors: [{ type: "NOT_FOUND", path: ["repository", "p0"] }],
        },
      },
    ]);

    const answer = await reader(command)("acme/web", [7, 8]);

    expect([...answer.keys()]).toEqual([8]);
  });

  test("leaves out a pull request with a state that it does not know", async () => {
    const command = fakeGh([
      pulls({ ...OPEN, state: "DRAFT" }, { ...OPEN, state: "CLOSED" }),
    ]);

    expect([...(await reader(command)("acme/web", [7, 8])).keys()]).toEqual([
      8,
    ]);
  });

  test("leaves out an alias that is not a pull request", async () => {
    const command = fakeGh([pulls("odd", OPEN)]);

    expect([...(await reader(command)("acme/web", [7, 8])).keys()]).toEqual([
      8,
    ]);
  });

  // 断られた PR は null で返り、ほかの別名の答えは、そのまま返る。
  test("leaves out a number that the organization refused and keeps the others", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        json: {
          data: { repository: { p0: null, p1: { ...OPEN, state: "CLOSED" } } },
          errors: [{ type: "FORBIDDEN", path: ["repository", "p0"] }],
        },
      },
    ]);

    expect([...(await reader(command)("acme/web", [7, 8])).keys()]).toEqual([
      8,
    ]);
  });

  // 誤りの種類が1つでも `NOT_FOUND` と `FORBIDDEN` のほかなら、そのまとまり(最大50件)は、読めなかったものにする。
  test("drops the whole batch when an error of another type comes with NOT_FOUND", async () => {
    const command = fakeGh([
      {
        exitCode: 1,
        stderr: "gh: Something went wrong",
        json: {
          data: { repository: { p0: null, p1: { ...OPEN, state: "CLOSED" } } },
          errors: [
            { type: "NOT_FOUND", path: ["repository", "p0"] },
            { type: "INTERNAL", path: ["repository", "p1"] },
          ],
        },
      },
    ]);

    expect((await reader(command)("acme/web", [7, 8])).size).toBe(0);
  });

  test("reads nothing when gh does not finish in time", async () => {
    const command = join(folder, "slow-gh");
    // 眠りが終わっても、空の出力で同じ結果になる。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
    placeFakeCommand(command, "sleep 60");

    expect((await rawReader(command, 200)("acme/web", [7])).states.size).toBe(
      0,
    );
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

    expect((await reader(command)("acme/web", [7])).size).toBe(0);
  });

  test("reads nothing from an answer in a shape that it does not know", async () => {
    const command = fakeGh([{ json: { data: {} } }]);

    expect((await reader(command)("acme/web", [7])).size).toBe(0);
  });

  test.each([
    ["a name that is not owner/name", "web", [7]],
    ["a number that is zero", "acme/web", [0]],
    ["a number that is not an integer", "acme/web", [1.5]],
    ["a number that is negative", "acme/web", [-3]],
  ])("does not call gh for %s", async (_case, fullName, numbers) => {
    const command = fakeGh([pulls(OPEN)]);

    await reader(command)(fullName, numbers);

    expect(calls()).toBe(0);
  });

  test.each([
    ["a login that gh asks for", { exitCode: 4, stderr: "gh auth login" }],
    [
      "a rate limit",
      {
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      },
    ],
    ["a failing gh", { exitCode: 1, stderr: "boom" }],
  ])("reads nothing on %s, never as closed", async (_case, answer) => {
    const command = fakeGh([answer]);

    expect((await reader(command)("acme/web", [7])).size).toBe(0);
  });

  test("still reads the other batch when one batch fails", async () => {
    const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
    const command = fakeGh([
      { exitCode: 1, stderr: "boom" },
      pulls({ ...OPEN, state: "CLOSED" }),
    ]);

    expect([...(await reader(command)("acme/web", numbers)).keys()]).toEqual([
      51,
    ]);
  });

  test("stops asking and tells the rate limit when GitHub limits the rate", async () => {
    const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
    const command = fakeGh([
      {
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      },
      pulls(OPEN),
    ]);

    expect([
      (await rawReader(command)("acme/web", numbers)).rateLimited,
      calls(),
    ]).toEqual([true, 1]);
  });

  test("keeps what it read before the rate limit", async () => {
    const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
    const command = fakeGh([
      pulls(...numbers.slice(0, 50).map(() => OPEN)),
      {
        exitCode: 1,
        json: { errors: [{ type: "RATE_LIMITED", message: "slow down" }] },
      },
    ]);

    expect((await rawReader(command)("acme/web", numbers)).states.size).toBe(
      50,
    );
  });

  test("does not tell the rate limit for another failure", async () => {
    const command = fakeGh([{ exitCode: 1, stderr: "boom" }]);

    expect((await rawReader(command)("acme/web", [7])).rateLimited).toBe(false);
  });

  test.each<[string, Answer, string[]]>([
    [
      "every question fails",
      { exitCode: 1, stderr: "boom" },
      ["gh_unexpected"],
    ],
    ["every answer has another form", { json: { data: 3 } }, ["gh_unexpected"]],
    [
      "GitHub limits the rate",
      {
        exitCode: 1,
        stderr: "API rate limit exceeded",
      },
      ["gh_rate_limited"],
    ],
    ["every question is answered", pulls(), []],
  ])(
    "tells at most one failure for a call of two questions when %s",
    async (_case, answer, failures) => {
      const numbers = Array.from({ length: 51 }, (_, index) => index + 1);
      const unread: string[] = [];
      const command = fakeGh([answer, answer]);

      await rawReader(command, TIMEOUT_MS, (failure) => unread.push(failure))(
        "acme/web",
        numbers,
      );

      expect(unread).toEqual(failures);
    },
  );

  test("reads nothing when gh cannot run", async () => {
    const command = join(folder, "missing-gh");

    expect((await reader(command)("acme/web", [7])).size).toBe(0);
  });
});
