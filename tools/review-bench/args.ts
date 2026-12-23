// 引数を読む。使い方は docs/development/review-bench.md にある。

import { parseArgs } from "node:util";

import {
  AGENT_MODEL_ALIASES,
  type AgentModelAlias,
  isAgentModelAlias,
} from "@/server/domain/agent-model";

/** 比べて流すときの引数。 */
export type CompareArgs = {
  readonly kind: "compare";
  /** A の指示文を作るコミット。省けば undefined で、A も作業ツリーから作る。 */
  readonly base: string | undefined;
  /** A と B のモデル。渡さないなら null。 */
  readonly models: readonly [AgentModelAlias | null, AgentModelAlias | null];
  readonly problems: "everyday" | "all" | readonly string[];
  readonly rounds: number;
  readonly limitUsd: number;
  readonly judgeModel: AgentModelAlias;
  readonly dryRun: boolean;
};

/** 引数を読んだ結果。`tally` は、結果のファイルから集計だけを出し直す。 */
export type BenchArgs =
  CompareArgs | { readonly kind: "tally"; readonly file: string };

const DEFAULT_ROUNDS = 2;
const DEFAULT_LIMIT_USD = 60;
const DEFAULT_JUDGE_MODEL: AgentModelAlias = "sonnet";

function modelOf(option: string, value: string): AgentModelAlias {
  if (isAgentModelAlias(value)) return value;
  throw new Error(
    `${option} takes ${AGENT_MODEL_ALIASES.join(", ")}: ${value}`,
  );
}

function modelsOf(value: string | undefined): CompareArgs["models"] {
  if (value === undefined) return [null, null];
  const [first = "", second = first, ...rest] = value.split(",");
  if (rest.length > 0) {
    throw new Error(`--model takes one or two models: ${value}`);
  }
  return [modelOf("--model", first), modelOf("--model", second)];
}

function problemsOf(value: string | undefined): CompareArgs["problems"] {
  if (value === undefined) return "everyday";
  return value === "all" ? "all" : value.split(",");
}

function roundsOf(value: string | undefined): number {
  if (value === undefined) return DEFAULT_ROUNDS;
  if (!/^[1-9]\d?$/.test(value)) {
    throw new Error(`--rounds takes a whole number from 1 to 99: ${value}`);
  }
  return Number(value);
}

function limitOf(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT_USD;
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error(`--limit-usd takes a number above 0: ${value}`);
  }
  return limit;
}

/**
 * 引数を読む。
 *
 * @param argv コマンドの名前を除いた引数。
 * @returns 読んだ引数。
 * @throws 知らない引数か、読めない値があるとき。`--tally` を、ほかの引数と一緒に渡したとき。
 */
export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      base: { type: "string" },
      model: { type: "string" },
      problems: { type: "string" },
      rounds: { type: "string" },
      "limit-usd": { type: "string" },
      "judge-model": { type: "string" },
      "dry-run": { type: "boolean" },
      tally: { type: "string" },
    },
  });
  if (values.tally !== undefined) {
    if (Object.keys(values).length > 1) {
      throw new Error("--tally cannot be used with other options");
    }
    return { kind: "tally", file: values.tally };
  }
  const judgeModel = values["judge-model"];
  return {
    kind: "compare",
    base: values.base,
    models: modelsOf(values.model),
    problems: problemsOf(values.problems),
    rounds: roundsOf(values.rounds),
    limitUsd: limitOf(values["limit-usd"]),
    judgeModel:
      judgeModel === undefined
        ? DEFAULT_JUDGE_MODEL
        : modelOf("--judge-model", judgeModel),
    dryRun: values["dry-run"] ?? false,
  };
}
