// 2通りのレビューを、用意から集計まで流す。

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

import { type BenchAgent, createBenchAgent } from "./agent";
import type { CompareArgs } from "./args";
import {
  type ArmPrompts,
  buildPrompts,
  checkReportReader,
  type PromptSource,
} from "./arm";
import { estimateText, fitsLimit } from "./budget";
import { judge } from "./judge";
import {
  type PreparedProblem,
  prepareProblem,
  preparePromptTree,
  resolveCommit,
} from "./prepare";
import { type Problem, selectProblems } from "./problems";
import {
  ARM_NAMES,
  type ArmName,
  type BenchResult,
  type RunResult,
  writeResult,
} from "./result";
import { review } from "./review";
import { tallyText } from "./tally";

/** `runBench` に渡すもの。 */
export type BenchOptions = {
  readonly args: CompareArgs;
  readonly problems: readonly Problem[];
  /** 問題と `--base` のコミットを持つリポジトリの直下。 */
  readonly root: string;
  /** B の指示文を作る、作業ツリーの直下。`node_modules` も、ここから使う。 */
  readonly workingTree: string;
  /** 用意したものを置く一時フォルダ。消すのは、呼ぶ側である。 */
  readonly folder: string;
  /** 結果のフォルダを作る場所。 */
  readonly resultsDir: string;
  /** claude のパスか名前。 */
  readonly command: string;
  /** ファクトリー専用のログインのフォルダ。 */
  readonly loginDir: string;
  readonly registry: ProcessRegistry;
  readonly log: (text: string) => void;
};

/** 比べる1通り。 */
type Arm = {
  readonly source: PromptSource;
  readonly model: CompareArgs["models"][number];
  readonly prompts: ArmPrompts;
};

function sameArms(a: Arm, b: Arm): boolean {
  return a.model === b.model && Bun.deepEquals(a.prompts, b.prompts);
}

// 2通りの指示文を作る。エージェントを起こす前に、すべて作れることと、報告を読めることを確かめる。
async function createArms(
  options: BenchOptions,
  prepared: readonly PreparedProblem[],
): Promise<Record<ArmName, Arm>> {
  const { args, workingTree, registry } = options;
  const working: PromptSource = {
    label: "the working tree",
    tree: workingTree,
    registry,
  };
  let base = working;
  if (args.base !== undefined) {
    const commit = await resolveCommit(options, args.base);
    base = {
      label: `commit ${commit.slice(0, 12)}`,
      tree: await preparePromptTree(
        options,
        commit,
        join(workingTree, "node_modules"),
      ),
      registry,
    };
  }
  const nonce = crypto.randomUUID();
  const [promptsA, promptsB] = await Promise.all([
    buildPrompts(base, prepared, nonce),
    buildPrompts(working, prepared, nonce),
  ]);
  await Promise.all([checkReportReader(base), checkReportReader(working)]);
  const [modelA, modelB] = args.models;
  const arms = {
    A: { source: base, model: modelA, prompts: promptsA },
    B: { source: working, model: modelB, prompts: promptsB },
  };
  if (sameArms(arms.A, arms.B)) {
    throw new Error(
      "The two sides have the same prompts and the same model. Change the prompts, --base or --model.",
    );
  }
  return arms;
}

// まだ流していない回の結果。
function notRun(
  arm: ArmName,
  round: number,
  problem: Problem,
  reason: string,
): RunResult {
  return {
    arm,
    round,
    pr: problem.pr,
    head: problem.head,
    status: "not_run",
    reason,
    defects: problem.defects.map(({ id }) => ({
      id,
      hit: null,
      evidence: [],
      reason: "",
    })),
    findings: [],
    reviewCostUsd: 0,
    judgeCostUsd: 0,
    costEstimated: false,
    outsideReads: 0,
    unconfirmedReads: 0,
    models: [],
  };
}

// 1つの問題を、1通りで1回流し、判定する。
async function runOnce(
  agent: BenchAgent,
  input: {
    readonly name: ArmName;
    readonly arm: Arm;
    readonly round: number;
    readonly index: number;
    readonly prepared: PreparedProblem;
    readonly judgeModel: CompareArgs["judgeModel"];
    readonly resultDir: string;
  },
): Promise<{ readonly run: RunResult; readonly usageLimited: boolean }> {
  const { name, arm, round, index, prepared, judgeModel, resultDir } = input;
  const { problem } = prepared;
  const logName = `${name}${round}-${problem.pr}-${problem.head.slice(0, 9)}`;
  const reviewed = await review(agent, {
    source: arm.source,
    prepared,
    model: arm.model,
    prompt: arm.prompts.reviews[index] ?? "",
    reports: arm.prompts.reports,
    logFile: join(resultDir, `${logName}.jsonl`),
  });
  const run: RunResult = {
    ...notRun(name, round, problem, ""),
    status: reviewed.findings === null ? "no_report" : "reviewed",
    reason: reviewed.reason,
    findings: [...(reviewed.findings ?? [])],
    reviewCostUsd: reviewed.cost.costUsd,
    costEstimated: reviewed.cost.estimated,
    outsideReads: reviewed.outsideReads,
    unconfirmedReads: reviewed.unconfirmedReads,
    models: [...reviewed.models],
  };
  const { findings } = reviewed;
  if (findings === null) return { run, usageLimited: reviewed.usageLimited };
  const judged = await Promise.all(
    problem.defects.map(async (defect) => ({
      id: defect.id,
      ...(await judge(agent, {
        defect,
        findings,
        model: judgeModel,
        logFile: join(resultDir, `${logName}-judge-${defect.id}.jsonl`),
      })),
    })),
  );
  return {
    run: {
      ...run,
      defects: judged.map(({ id, judgement }) => ({
        id,
        hit: judgement.hit,
        evidence: [...judgement.evidence],
        reason: judgement.reason,
      })),
      judgeCostUsd: judged.reduce((total, one) => total + one.cost.costUsd, 0),
      costEstimated:
        run.costEstimated || judged.some((one) => one.cost.estimated),
    },
    usageLimited: judged.some((one) => one.usageLimited),
  };
}

/**
 * 2通りのレビューを比べる。
 *
 * 回、問題の順に、2通りを同時に流す。時間帯による差を、片方だけに寄せないためである。
 * 金額の上限を超えうるか、利用の上限に達したら、残りの組を始めず、`not_run` のまま残す。
 *
 * @param options 引数と、読む場所と、書く場所。
 * @returns 結果のファイル。`--dry-run` なら undefined。
 * @throws 用意ができないか、2通りが同じとき。このときは、エージェントを1つも起こしていない。
 */
export async function runBench(
  options: BenchOptions,
): Promise<string | undefined> {
  const { args, folder, log } = options;
  const problems = selectProblems(options.problems, args.problems);
  const prepared = await Promise.all(
    problems.map((problem) => prepareProblem(options, problem)),
  );
  const arms = await createArms(options, prepared);
  log(estimateText(problems, args.rounds, args.limitUsd));
  if (args.dryRun) return undefined;

  const agent = await createBenchAgent({ ...options, folder });
  const startedAt = new Date().toISOString();
  const resultDir = join(
    options.resultsDir,
    startedAt.replaceAll(/[:.]/g, "-"),
  );
  mkdirSync(resultDir, { recursive: true });
  const file = join(resultDir, "result.json");
  const pairs = Array.from(
    { length: args.rounds },
    (_, index) => index + 1,
  ).flatMap((round) =>
    prepared.map((one, index) => ({ round, index, prepared: one })),
  );
  const result: BenchResult = {
    startedAt,
    judgeModel: args.judgeModel,
    arms: {
      A: { prompts: arms.A.source.label, model: arms.A.model },
      B: { prompts: arms.B.source.label, model: arms.B.model },
    },
    // 途中で止めても、流していない回が分かるよう、先にすべての回を並べる。
    runs: pairs.flatMap((pair) =>
      ARM_NAMES.map((name) =>
        notRun(name, pair.round, pair.prepared.problem, "not started"),
      ),
    ),
  };
  const replace = (run: RunResult) => {
    result.runs = result.runs.map((old) =>
      old.arm === run.arm && old.round === run.round && old.head === run.head
        ? run
        : old,
    );
    writeResult(file, result);
  };
  writeResult(file, result);
  log(`Results: ${file}`);

  let stopped: string | undefined;
  for (const pair of pairs) {
    const { problem } = pair.prepared;
    const spent = result.runs.reduce(
      (total, run) => total + run.reviewCostUsd + run.judgeCostUsd,
      0,
    );
    if (stopped === undefined && !fitsLimit(spent, problem, args.limitUsd)) {
      stopped = "the cost could go above the limit";
      log(`Stopped after $${spent.toFixed(2)}: ${stopped}`);
    }
    if (stopped !== undefined) {
      for (const name of ARM_NAMES) {
        replace(notRun(name, pair.round, problem, stopped));
      }
      continue;
    }
    log(`Round ${pair.round}, PR #${problem.pr} (${problem.head.slice(0, 9)})`);
    const limited = await Promise.all(
      ARM_NAMES.map(async (name) => {
        const { run, usageLimited } = await runOnce(agent, {
          ...pair,
          name,
          arm: arms[name],
          judgeModel: args.judgeModel,
          resultDir,
        });
        replace(run);
        return usageLimited;
      }),
    );
    if (limited.includes(true)) {
      stopped = "the usage limit was reached";
      log(`Stopped: ${stopped}`);
    }
  }
  log(`\n${tallyText(result)}`);
  return file;
}
