// 比べる2通りのそれぞれで、その木のコードから、指示文を作り、報告を読む。

import { join } from "node:path";

import type { z } from "zod";

import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

import {
  type ArmRequest,
  type Finding,
  promptsAnswerSchema,
  reportAnswerSchema,
} from "./arm-messages";
import type { PreparedProblem } from "./prepare";

const CHILD = join(import.meta.dir, "arm-child.ts");
const CHILD_TIMEOUT_MS = 60_000;

// 通った検証として、2通りに同じく渡す名前。本番でも、設定の検証の名前がふつう渡る。
const VERIFIED_CHECKS = [
  "format",
  "lint",
  "typecheck",
  "depcruise",
  "knip",
  "test",
].map((name) => ({ name }));

/** 1通りの指示文。 */
export type ArmPrompts = {
  /** 問題の順の、レビューを頼む文。 */
  readonly reviews: readonly string[];
  /** 報告を頼む文。初回と、頼み直しの順。 */
  readonly reports: readonly [string, string];
};

/** 指示文の元になる木。 */
export type PromptSource = {
  /** 人が読む名前。コミットか、作業ツリーである。 */
  readonly label: string;
  /** 木の直下。 */
  readonly tree: string;
  readonly registry: ProcessRegistry;
};

async function ask<Answer>(
  { label, tree, registry }: PromptSource,
  request: ArmRequest,
  schema: z.ZodType<Answer>,
): Promise<Answer> {
  const result = await runCommandResult(
    // 入っていない依存を、npm から取りに行かせない。
    [process.execPath, "--no-install", CHILD, tree],
    {
      cwd: tree,
      env: childEnv(process.env, {}),
      timeoutMs: CHILD_TIMEOUT_MS,
      stdin: JSON.stringify(request),
      registry,
    },
  );
  if (typeof result === "string") {
    throw new Error(`The code of ${label} did not run: ${result}`);
  }
  if (result.exitCode !== 0) {
    throw new Error(`The code of ${label} failed:\n${result.stderr.trim()}`);
  }
  return schema.parse(JSON.parse(result.stdout));
}

/**
 * すべての問題の指示文を作る。
 *
 * 古いコミットのコードは、引数を無視して、別の文を作ることがある。渡したものが文に入っているかを確かめる。
 *
 * @param source 指示文の元になる木。
 * @param prepared 用意した問題。
 * @param nonce 区切りの値。2通りの文を比べられるよう、同じ値を渡す。
 * @throws 文を作れないか、渡したものが文に入っていないとき。
 */
export async function buildPrompts(
  source: PromptSource,
  prepared: readonly PreparedProblem[],
  nonce: string,
): Promise<ArmPrompts> {
  const answer = await ask(
    source,
    {
      kind: "prompts",
      reviews: prepared.map(({ problem, patchPath }) => ({
        title: problem.title,
        description: problem.description,
        patchPath,
        headSha: problem.head,
      })),
      verifiedChecks: VERIFIED_CHECKS,
      nonce,
    },
    promptsAnswerSchema,
  );
  prepared.forEach(({ problem, patchPath }, index) => {
    const prompt = answer.reviews[index] ?? "";
    const parts = [patchPath, problem.head, problem.title, problem.description];
    if (!parts.every((part) => prompt.includes(part))) {
      throw new Error(
        `The review prompt of ${source.label} does not contain the patch, the commit, the title and the description`,
      );
    }
  });
  // 答えの形を文で頼めない古いコードでは、報告が1つも読めず、費用だけがかかる。
  if (!answer.reports.every((prompt) => prompt.includes("`json`"))) {
    throw new Error(
      `The report prompt of ${source.label} does not ask for JSON in text`,
    );
  }
  return answer;
}

/**
 * エージェントの答えを、その木のコードで、レビューの報告として読む。
 *
 * @param source 指示文の元になる木。
 * @param value 答えの JSON の値。中身は検証していない。JSON として読めなかった答えは null にする。
 * @param headSha レビューしたコミット。
 * @returns 指摘。決まった形でなければ null。
 */
export async function readFindings(
  source: PromptSource,
  value: unknown,
  headSha: string,
): Promise<readonly Finding[] | null> {
  const answer = await ask(
    source,
    { kind: "report", value, headSha },
    reportAnswerSchema,
  );
  return answer.findings;
}

// 起動の前に読ませる、見本の報告。指摘の欄の違いは、指摘が1件はないと分からない。
const SAMPLE_REPORT = {
  summary: "Sample",
  findings: [
    {
      path: "sample.ts",
      line: 1,
      label: "must",
      depth: null,
      title: "Sample",
      body: "Sample",
      checked: ["Sample"],
    },
  ],
  unverified: [],
  checked: [],
};

/**
 * その木のコードが読んだ報告を、道具が使えるかを、見本の報告で確かめる。
 *
 * 指示文を作れても、指摘の欄が違うコミットがある。確かめずに流すと、費用を使った後に、報告がすべて失われる。
 *
 * @param source 指示文の元になる木。
 * @throws 見本の指摘を読めないとき。
 */
export async function checkReportReader(source: PromptSource): Promise<void> {
  let findings: readonly Finding[] | null;
  try {
    findings = await readFindings(source, SAMPLE_REPORT, "0".repeat(40));
  } catch (error) {
    throw new Error(
      `The code of ${source.label} cannot read a report for this tool: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (findings?.length !== SAMPLE_REPORT.findings.length) {
    throw new Error(
      `The code of ${source.label} cannot read a report for this tool: the finding of the sample was lost`,
    );
  }
}
