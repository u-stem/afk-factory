import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { verifiedMergeBases } from "@/server/infrastructure/git/verified-history";
import {
  createVerifiedObjects,
  type RunInView,
} from "@/server/infrastructure/git/verified-objects";

let root: string;
let repo: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "verified-history-"));
  repo = join(root, "repo.git");
  git(["init", "--quiet", "--bare", "--object-format=sha1", repo]);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function spawn(args: readonly string[], stdin: string) {
  const { exitCode, stdout, stderr } = Bun.spawnSync(["git", ...args], {
    stdin: Buffer.from(stdin),
    env: {
      PATH: process.env.PATH ?? "",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  return {
    // 合図で止まったときは null。
    exitCode: exitCode ?? -1,
    stdout: stdout.toString("latin1"),
    stderr: stderr.toString(),
  };
}

function git(args: readonly string[], stdin = ""): string {
  const run = spawn(args, stdin);
  // `merge-base` は、共通の祖先がなければ 1 で終わる。
  if (run.exitCode !== 0 && run.exitCode !== 1) throw new Error(run.stderr);
  return run.stdout;
}

const run: RunInView = async (args, stdin) =>
  spawn([`--git-dir=${repo}`, ...args], stdin);

type Node = { readonly time: number; readonly parents: readonly number[] };

// 履歴を1度に書き、コミットの SHA を、並びの順に返す。
function write(nodes: readonly Node[]): string[] {
  const marks = join(root, "marks");
  const stream = nodes.map(({ time, parents }, index) =>
    [
      `commit refs/heads/n${index}`,
      `mark :${index + 1}`,
      `committer T <t@example.com> ${time} +0000`,
      `data <<END\n${index}\nEND`,
      ...parents.map(
        (parent, order) => `${order === 0 ? "from" : "merge"} :${parent + 1}`,
      ),
      "",
      "",
    ].join("\n"),
  );
  git(
    [
      `--git-dir=${repo}`,
      "fast-import",
      "--quiet",
      "--force",
      `--export-marks=${marks}`,
    ],
    stream.join(""),
  );
  return readFileSync(marks, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.slice(1).split(" "))
    .toSorted(([a], [b]) => Number(a) - Number(b))
    .map(([, sha]) => sha ?? "");
}

function mine(first: string, second: string): Promise<string[]> {
  return verifiedMergeBases(
    createVerifiedObjects(run, "merge-base"),
    run,
    first,
    second,
  );
}

function gits(first: string, second: string): string[] {
  return git([`--git-dir=${repo}`, "merge-base", "--all", first, second])
    .split("\n")
    .filter((line) => line !== "");
}

// 決まった種の、0 以上 `below` 未満の整数の並び。
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((state / 2 ** 31) * below);
  };
}

test.each([1, 2, 3, 4])(
  "answers what git answers for a history with merges and wrong clocks (%d)",
  async (seed) => {
    const next = numbers(seed);
    const nodes: Node[] = Array.from({ length: 40 }, (_, index) => {
      const near = () => Math.max(0, index - 1 - next(5));
      const count = index === 0 || next(12) === 0 ? 0 : 1 + next(2);
      return {
        time: 1_700_000_000 + index * 10 + (next(4) === 0 ? -next(300) : 0),
        parents: [...new Set(Array.from({ length: count }, near))],
      };
    });
    const shas = write(nodes);

    for (let pair = 0; pair < 15; pair += 1) {
      const first = shas[next(40)] ?? "";
      const second = shas[next(40)] ?? "";
      expect((await mine(first, second)).toSorted()).toEqual(
        gits(first, second).toSorted(),
      );
    }
  },
  30_000,
);

test("drops a candidate that only wrong clocks made", async () => {
  // 0 は、1 を挟んで 2 の祖先である。1 の日時が最も古いので、0 と 2 の両方が候補に残ったところで、残りは古い 1 だけになる。
  const [, , best = "", first = "", second = ""] = write([
    { time: 5000, parents: [] },
    { time: 1000, parents: [0] },
    { time: 4000, parents: [1] },
    { time: 6000, parents: [2, 0] },
    { time: 6001, parents: [2, 0] },
  ]);

  expect(await mine(first, second)).toEqual([best]);
});

test("reads a long history in few runs of git", async () => {
  const shas = write(
    Array.from({ length: 5000 }, (_, index) => ({
      time: 1_700_000_000 + index,
      parents: index === 0 ? [] : [index - 1],
    })),
  );
  let runs = 0;
  const counted: RunInView = (args, stdin) => {
    runs += 1;
    return run(args, stdin);
  };

  expect(
    await verifiedMergeBases(
      createVerifiedObjects(counted, "merge-base"),
      counted,
      shas[0] ?? "",
      shas.at(-1) ?? "",
    ),
  ).toEqual([shas[0] ?? ""]);
  expect(runs).toBeLessThan(30);
});

test("finds the answer without the list of the commits to read ahead", async () => {
  const [root = "", first = "", second = ""] = write([
    { time: 1000, parents: [] },
    { time: 2000, parents: [0] },
    { time: 3000, parents: [0] },
  ]);
  const withoutList: RunInView = async (args, stdin) =>
    args[0] === "rev-list" ? undefined : run(args, stdin);

  expect(
    await verifiedMergeBases(
      createVerifiedObjects(withoutList, "merge-base"),
      withoutList,
      first,
      second,
    ),
  ).toEqual([root]);
});
