import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  createRepository,
  type TestRepository,
} from "@tools/mutation/repository.test-support";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

import type { CompareArgs } from "./args";
import { placeFakeClaude, type Scenario } from "./fake-claude.test-support";
import type { Problem } from "./problems";
import { readResult } from "./result";
import { runBench } from "./run";

const TIMEOUT_MS = 60_000;
const ROOT = resolve(import.meta.dir, "../..");

const FINDING = {
  path: "a.ts",
  line: 1,
  label: "must",
  depth: null,
  title: "Title",
  body: "Body",
  checked: [],
};

function reportOf(findings: readonly unknown[]): string {
  const report = { summary: "Summary", findings, unverified: [], checked: [] };
  return `\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
}

const FOUND: Scenario = {
  report: reportOf([FINDING]),
  judgement: { hit: true, evidence: [1], reason: "same" },
};

const ARGS: CompareArgs = {
  kind: "compare",
  base: undefined,
  models: ["opus", "sonnet"],
  problems: "everyday",
  rounds: 1,
  limitUsd: 60,
  judgeModel: "haiku",
  dryRun: false,
};

let repository: TestRepository;
let folder: string;
let logged: string[];

beforeEach(async () => {
  repository = await createRepository({ "a.ts": "old\n" }, { "a.ts": "new\n" });
  folder = dirname(repository.root);
  logged = [];
});

afterEach(() => repository.remove());

async function bench(scenario: Scenario, args: Partial<CompareArgs> = {}) {
  const claude = await placeFakeClaude(folder, scenario);
  const work = join(folder, "work");
  mkdirSync(work);
  const problem: Problem = {
    pr: 1,
    base: repository.base,
    head: repository.git("rev-parse", "HEAD").trim(),
    title: "TITLE",
    description: "DESCRIPTION",
    everyday: true,
    defects: [{ id: "1-a", file: "a.ts", what: "WHAT", foundWhen: "WHEN" }],
  };
  const run = () =>
    runBench({
      args: { ...ARGS, ...args },
      problems: [problem],
      root: repository.root,
      workingTree: ROOT,
      folder: work,
      resultsDir: join(folder, "results"),
      command: claude.command,
      loginDir: join(folder, "login"),
      registry: createProcessRegistry(),
      log: (text) => logged.push(text),
    });
  const finished = async () => {
    const file = await run();
    if (file === undefined) throw new Error("no result");
    return readResult(file);
  };
  return { calls: claude.calls, run, finished };
}

function valueOf(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

// 作業ツリーと違う指示文を作るコミットを足す。`reader` は、報告を読むファイルの中身である。
async function commitPrompts(reader: string): Promise<string> {
  await Bun.write(
    join(
      repository.root,
      "src/server/application/run-work-item-pre-review-prompts.ts",
    ),
    `export const preReviewPrompt = (input) => "OLD REVIEW " + JSON.stringify(input);
    export const preReviewReportPrompt = () => "OLD REPORT \`json\`";`,
  );
  await Bun.write(
    join(repository.root, "src/server/infrastructure/review-report.ts"),
    reader,
  );
  repository.git("add", "-A");
  repository.git("commit", "-q", "-m", "prompts");
  return repository.git("rev-parse", "HEAD").trim();
}

// 失敗を待ち、その文を返す。成功すれば空。
async function messageOf(running: Promise<unknown>): Promise<string> {
  try {
    await running;
    return "";
  } catch (error) {
    return String(error);
  }
}

describe("runBench", () => {
  test(
    "reviews and judges with both sides through the launch of the factory",
    async () => {
      const { calls, finished } = await bench(FOUND);
      const { runs } = await finished();

      // 報告の起動の金額は累計なので、レビューは $0.75 である。
      expect(runs).toMatchObject(
        ["A", "B"].map((arm) => ({
          arm,
          status: "reviewed",
          defects: [{ id: "1-a", hit: true, evidence: [1], reason: "same" }],
          findings: [FINDING],
          reviewCostUsd: 0.75,
          judgeCostUsd: 0.125,
          costEstimated: false,
          outsideReads: 0,
          unconfirmedReads: 0,
        })),
      );
      const made = calls();
      expect(made.map((call) => call.kind).toSorted()).toEqual([
        "judge",
        "judge",
        "read",
        "read",
        "report",
        "report",
      ]);
      for (const call of made) {
        expect(call.cache).toBe("1");
        expect(call.login).toBe(join(folder, "login"));
        expect(call.hasGit).toBe(false);
      }
      const modelsOf = (kind: string) =>
        made
          .filter((call) => call.kind === kind)
          .map((call) => valueOf(call.args, "--model") ?? "")
          .toSorted();
      expect(modelsOf("read")).toEqual(["opus", "sonnet"]);
      expect(modelsOf("report")).toEqual(["opus", "sonnet"]);
      expect(modelsOf("judge")).toEqual(["haiku", "haiku"]);
      const read = made.find((call) => call.kind === "read");
      expect(valueOf(read?.args ?? [], "--tools")).toBe("Read,Grep,Glob");
      expect(read?.args).not.toContain("--mcp-config");
      const report = made.find((call) => call.kind === "report");
      expect(valueOf(report?.args ?? [], "--max-budget-usd")).toBe("3.5");
      expect(logged.at(-1)).toMatch(/^1-a +hit +hit$/m);
    },
    TIMEOUT_MS,
  );

  test(
    "gives each side the prompts of its own code",
    async () => {
      const base = await commitPrompts(
        "export const REVIEW_REPORT_FORMAT = { parse: (value) => value };",
      );
      const { calls, finished } = await bench(FOUND, { base });
      const { runs } = await finished();

      expect(runs.map((run) => run.status)).toEqual(["reviewed", "reviewed"]);
      // A は opus、B は sonnet で動く。頼みの文は、最後の引数である。
      const madeWithOld = (kind: string) =>
        Object.fromEntries(
          calls()
            .filter((call) => call.kind === kind)
            .map((call) => [
              valueOf(call.args, "--model"),
              call.args.at(-1)?.startsWith("OLD "),
            ]),
        );
      expect(madeWithOld("read")).toEqual({ opus: true, sonnet: false });
      expect(madeWithOld("report")).toEqual({ opus: true, sonnet: false });
    },
    TIMEOUT_MS,
  );

  test(
    "keeps the cost and the other side when the code of one side cannot read the report",
    async () => {
      // 起動の前に読ませる見本は読めて、本物の報告だけを読めないコード。
      const base = await commitPrompts(
        `export const REVIEW_REPORT_FORMAT = {
          parse: (value) => {
            if (value.summary === "Summary") throw new Error("unreadable");
            return value;
          },
        };`,
      );
      const { finished } = await bench(FOUND, { base });
      const { runs } = await finished();

      expect(runs).toMatchObject([
        { arm: "A", status: "no_report", reviewCostUsd: 0.75 },
        { arm: "B", status: "reviewed", reviewCostUsd: 0.75 },
      ]);
      expect(runs[0]?.reason).toStartWith("the report could not be read:");
    },
    TIMEOUT_MS,
  );

  test(
    "does not start a round that can go above the limit",
    async () => {
      // 1つの組の上限は $8.6 で、1回目に $1.75 を使う。
      const { calls, finished } = await bench(FOUND, {
        rounds: 2,
        limitUsd: 10,
      });
      const { runs } = await finished();

      expect(runs.map((run) => [run.round, run.status, run.reason])).toEqual([
        [1, "reviewed", null],
        [1, "reviewed", null],
        [2, "not_run", "the cost could go above the limit"],
        [2, "not_run", "the cost could go above the limit"],
      ]);
      expect(calls()).toHaveLength(6);
    },
    TIMEOUT_MS,
  );

  test(
    "tells a round without a report from a miss, after asking once more",
    async () => {
      const { calls, finished } = await bench({ ...FOUND, report: "No JSON." });
      const { runs } = await finished();

      expect(runs.map((run) => [run.status, run.defects[0]?.hit])).toEqual([
        ["no_report", null],
        ["no_report", null],
      ]);
      expect(calls().filter((call) => call.kind === "report")).toHaveLength(4);
      expect(calls().some((call) => call.kind === "judge")).toBe(false);
    },
    TIMEOUT_MS,
  );

  test(
    "counts the whole cap of a launch that ended without its cost",
    async () => {
      const { finished } = await bench({ ...FOUND, dies: true });
      const { runs } = await finished();

      expect(runs).toMatchObject([
        { status: "no_report", reviewCostUsd: 4, costEstimated: true },
        { status: "no_report", reviewCostUsd: 4, costEstimated: true },
      ]);
    },
    TIMEOUT_MS,
  );

  test(
    "marks a round that read outside the folder and the patch",
    async () => {
      const { finished } = await bench({
        ...FOUND,
        reads: join(repository.root, "a.ts"),
      });
      const { runs } = await finished();

      expect(runs.map((run) => run.outsideReads)).toEqual([1, 1]);
      expect(logged.at(-1)).toMatch(/^1-a +hit\* +hit\*$/m);
    },
    TIMEOUT_MS,
  );

  test(
    "counts no findings as a miss without a judgement",
    async () => {
      const { calls, finished } = await bench({
        ...FOUND,
        report: reportOf([]),
      });
      const { runs } = await finished();

      expect(runs.map((run) => run.defects[0]?.hit)).toEqual([false, false]);
      expect(calls().some((call) => call.kind === "judge")).toBe(false);
    },
    TIMEOUT_MS,
  );

  test(
    "only shows the estimate in a dry run",
    async () => {
      const { calls, run } = await bench(FOUND, { dryRun: true });

      expect(await run()).toBeUndefined();
      expect(logged.join("\n")).toContain("Reviews: 2 (4 to 6 launches)");
      expect(calls()).toEqual([]);
      expect(existsSync(join(folder, "results"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  test(
    "starts nothing when both sides are the same",
    async () => {
      const { calls, run } = await bench(FOUND, { models: ["opus", "opus"] });

      expect(await messageOf(run())).toContain(
        "the same prompts and the same model",
      );
      expect(calls()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "starts nothing when the commit cannot make the prompts",
    async () => {
      const { calls, run } = await bench(FOUND, { base: repository.base });

      expect(await messageOf(run())).toContain("The code of commit");
      expect(calls()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "starts nothing when the findings of the commit are in another form",
    async () => {
      // 指摘に `checked` の欄がなかったころのコミットと、同じ形を返す。
      const base = await commitPrompts(
        `export const REVIEW_REPORT_FORMAT = {
          parse: ({ findings }) => ({
            findings: findings.map(({ checked, ...finding }) => finding),
          }),
        };`,
      );
      const { calls, run } = await bench(FOUND, { base });

      expect(await messageOf(run())).toMatch(
        /The code of commit \w+ cannot read a report for this tool: [^]*checked/,
      );
      expect(calls()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
