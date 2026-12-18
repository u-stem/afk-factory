/**
 * ui-check が PATH の先頭に置く、偽の claude。
 *
 * `fakes.ts` が書き出すシェルの包みから、`bun fake-claude.ts <置き場> <claude の引数>` で動く。
 * 置き場には、セッションごとの金額と題、眠っている自分の pid を書く。
 * 動き方が `workflow` のときは、ワークフロー(`UI_CHECK_WORKFLOW`)に secrets を使うステップを足してコミットする。
 * 動き方が `setup` のときは、設定のファイルを足してコミットする(初期設定の項目)。
 * 題が失敗の見本(`stop-fixtures.ts`)の実行は、コミットも結果もなく、終了コード 1 で終わる(`agent_error`)。
 * 題が入力待ちの見本の実行は、ふつうにコミットし、どの呼び出しも最後の文に問いを書く(検証が通らず、問いと一緒に止まる)。
 * 作業の呼び出し(調査とレビューではなく、`--json-schema` もない呼び出し)は、作業ログの画面を撮るため、文、考え、道具の呼び出しを書く(`work-log-fixtures.ts`)。止められるまで待つ呼び出しは、道具の結果を返さないまま待つ。
 * PR の文を頼む呼び出しは、答えを出す道具(`StructuredOutput`)を呼んだ印も書く。
 * 起動の印と終わりの印には、作業ログが読む時刻(`written_at`)を足す。
 * 終わりの印の前に、モデルを呼んだ記録(`telemetry-fixtures.ts`)を、環境変数が指す送り先へ送る。送り先がなければ、送らない。止められるまで待つ呼び出しは、待つ前に送る(動いている起動が、記録をすでに持つ形にする)。
 * PR 前のレビューの呼び出し(プロンプトが、変更を別の目で読む頼みの文)は、動き方によらず、コミットしない。報告を頼まれたら、見本の報告を返す(`pre-review-fixtures.ts`)。
 * 調査の実行(プロンプトが調査を頼む文)は、動き方によらず、コミットしない。調査の報告を頼まれたら(`--json-schema` が報告の形なら)、題に合う見本の報告を返す(`investigation-fixtures.ts`)。
 * 修正依頼の実行(プロンプトに依頼の区切りがある呼び出し)は、ふつうにコミットする。置き場に `REVISION_SLEEP_FILE` があるあいだだけ、動き方によらず、止められるまで待つ。
 * ただし、依頼の中身が、質問(末尾が「?」)か、書き直しの頼み(「書き直」を含む)だけのときは、コミットしない(`replyKindOf`)。
 * `--json-schema` が修正依頼の答えの形なら、中身ごとに答える。質問には「回答」、書き直しの頼みには「見送り」、ほかには「修正」を返す。
 * 登録の前の確かめの形(`missing` を持つ形)なら、タイトルと説明で答えを選ぶ(`readinessOutput`)。
 * 説明が空なら足りない点を2つ、題が失敗の見本(`readiness-fixtures.ts`)なら決まった形でない答えを、ほかは足りないものなしを返す。
 * 着手の前の、パターンの判断の形(`openDecisions` を持つ形)なら、説明で答えを選ぶ(`patternRoutingOutput`)。
 * 説明に「決めること」の節があれば、開いた決めごとがあると、ほかは、決めごとはないと答える。
 * 初期設定の PR の文の形ならその文を、ほかは PR の題と本文を返す。
 * サーバーの `claude-login.ts` と `claude-runner.ts` が渡す引数だけをまねる。ほかの呼び出しは、気づけるように 2 で終わる。
 */

import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";

import {
  DESIGN_FIRST_TITLE,
  designOutput,
  redoneDesignOutput,
  requirementsOutput,
} from "./gate-document-fixtures";
import {
  investigationOutputFor,
  investigationWorkText,
} from "./investigation-fixtures";
import { preReviewOutput } from "./pre-review-fixtures";
import {
  READINESS_FAILED_TITLE,
  READINESS_MISSING_TEXTS,
  ROUTING_OPEN_DECISIONS_HEADING,
  ROUTING_REASONS,
} from "./readiness-fixtures";
import {
  reviewItemTitleOf,
  reviewOutputFor,
  reviewReadsNothing,
  reviewReadsOutside,
  reviewTriageFor,
} from "./review-fixtures";
import { riskFilesFor } from "./risk-fixtures";
import {
  AWAITING_INPUT_COSTS,
  AWAITING_INPUT_QUESTION,
  awaitingInputFilesFor,
  CHECKS_REPEAT_COSTS,
  CLOSING_STOP_COMMIT_CLOSING,
  CLOSING_STOP_QUESTION,
  NO_CHANGE_CONCLUSIONS,
  STOP_ITEMS,
} from "./stop-fixtures";
import { postTelemetry, telemetryBody } from "./telemetry-fixtures";
import {
  structuredOutputLines,
  type WorkFlavor,
  workLines,
} from "./work-log-fixtures";

// 引数の名前の一覧は、3つの集まりに分ける。`claude-runner.ts` の `claudeArgs` が渡す引数と、過不足なく同じになる。
// 同じかどうかは `fake-claude-args.small.test.ts` が確かめる。本物が引数を足すと、そのテストが落ちる。
// 値を1つ取る引数。値をいくつも取る引数は、下の `VARIADIC_FLAGS`。
export const VALUE_FLAGS = new Set([
  "--output-format",
  "--setting-sources",
  "--permission-mode",
  "--tools",
  "--append-system-prompt-file",
  "--settings",
  "--mcp-config",
  "--plugin-dir",
  "--max-budget-usd",
  "--resume",
  "--json-schema",
  "--model",
  "--effort",
]);

/** 値を取らない引数。 */
export const BOOLEAN_FLAGS = new Set([
  "-p",
  "--verbose",
  "--strict-mcp-config",
  "--no-session-persistence",
]);

// 次の `-` で始まる引数まで、値をいくつでも取る引数。値は、まねる動きに要らないので読み捨てる。
export const VARIADIC_FLAGS = new Set(["--disallowedTools"]);

// 呼び出しの種類ごとに、セッションの合計に足す金額(米ドル)。
const COSTS = { implement: 0.42, fix: 0.17, answer: 0.05 } as const;

// 5時間の枠と週の枠の使用率と、枠が戻るまでの秒数。
const FIVE_HOUR_UTILIZATION = 0.34;
const FIVE_HOUR_RESET_AFTER_SECONDS = 60 * 60;
const SEVEN_DAY_UTILIZATION = 0.04;
const SEVEN_DAY_RESET_AFTER_SECONDS = 3 * 24 * 60 * 60;

// ログインの期限までの日数。
const LOGIN_DAYS = 20;

const FALLBACK_TITLE = "ui-check の変更";

const COMMIT_TRAILER =
  "Co-Authored-By: afk-factory <noreply@afk-factory.invalid>";

/** `-p` で動かす呼び出し。 */
type PrintCall = {
  readonly kind: "print";
  readonly tools: readonly string[];
  readonly permissionMode: string;
  readonly mcpConfig: string | null;
  readonly pluginDir: string | null;
  readonly resume: string | null;
  readonly jsonSchema: string | null;
  /** `--model` で渡されたモデル。渡されなければ null。 */
  readonly model: string | null;
  readonly prompt: string;
};

type ClaudeCall = { readonly kind: "auth_status" } | PrintCall;

function unsupported(args: readonly string[]): Error {
  return new Error(`fake claude: unsupported call: ${args.join(" ")}`);
}

/**
 * claude の引数を読む。
 *
 * @param args コマンドの名前を除いた引数。
 * @returns ログインの確かめか、`-p` の呼び出し。
 * @throws まねない呼び出し(知らない引数、stream-json でない出力、`--` のないプロンプトなど)は `unsupported` を含む `Error`。
 */
export function parseClaudeArgs(args: readonly string[]): ClaudeCall {
  if (args.join(" ") === "auth status --json") return { kind: "auth_status" };
  const values = new Map<string, string>();
  const flags = new Set<string>();
  let prompt: string | null = null;
  let index = 0;
  while (index < args.length) {
    const arg = args[index] ?? "";
    const value = args[index + 1];
    if (arg === "--") {
      prompt = args.slice(index + 1).join(" ");
      break;
    }
    if (BOOLEAN_FLAGS.has(arg)) {
      flags.add(arg);
      index += 1;
    } else if (VALUE_FLAGS.has(arg) && value !== undefined) {
      values.set(arg, value);
      index += 2;
    } else if (VARIADIC_FLAGS.has(arg) && value?.startsWith("-") === false) {
      index += 1;
      while (args[index]?.startsWith("-") === false) index += 1;
    } else {
      throw unsupported(args);
    }
  }
  if (
    !flags.has("-p") ||
    values.get("--output-format") !== "stream-json" ||
    prompt === null
  ) {
    throw unsupported(args);
  }
  return {
    kind: "print",
    tools: (values.get("--tools") ?? "").split(",").filter((t) => t !== ""),
    permissionMode: values.get("--permission-mode") ?? "default",
    mcpConfig: values.get("--mcp-config") ?? null,
    pluginDir: values.get("--plugin-dir") ?? null,
    resume: values.get("--resume") ?? null,
    jsonSchema: values.get("--json-schema") ?? null,
    model: values.get("--model") ?? null,
    prompt,
  };
}

/** 拡張のフォルダから見つけたもの。skill とサブエージェントは `<plugin>:<name>` の形。 */
type Found = {
  readonly mcpServers: readonly string[];
  readonly plugin: { readonly name: string; readonly path: string } | null;
  readonly skills: readonly string[];
  readonly agents: readonly string[];
};

/** 偽の claude が名乗る版。修正依頼の実行以外の起動が使う。 */
export const FAKE_CLAUDE_VERSION = "2.1.348";

/**
 * 別名から完全な名前を引く表。本物の claude も、別名を完全な名前にして `system/init` に出す。
 * 表にない値(完全な名前や、打ち間違い)は、渡されたまま映す。本物も、存在しない名前をそのまま映す。
 */
const FAKE_MODEL_NAMES: Readonly<Record<string, string>> = {
  fable: "claude-fable-5-5",
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
};

/** モデルを渡されなかった、最初の起動が使うモデル。 */
export const FAKE_DEFAULT_MODEL = "claude-sonnet-5-5";

/**
 * 頼んだモデルと違うモデルで動く、見本の項目の題。
 *
 * 状況のタブの、食い違いの1行を写すための項目である(`modelNameOf`)。設計から始める見本の項目(`STORE_WORK_ITEMS.designFirst`)を使う。
 */
export const MODEL_MISMATCH_TITLE = DESIGN_FIRST_TITLE;

/** 食い違う見本の項目が、頼まれたモデルの代わりに動くモデル。 */
export const FAKE_FALLBACK_MODEL = "claude-haiku-5-5";

/**
 * モデルの完全な名前を決める。
 *
 * @param passed `--model` で渡された値。渡されなければ null。
 * @param previous 続けるセッションが前の起動で使ったモデル。新しいセッションなら undefined。
 * @param title 項目の題。食い違いの見本の項目(`MODEL_MISMATCH_TITLE`)は、モデルを渡されると、渡されたものと違う `FAKE_FALLBACK_MODEL` で動く。
 * @returns 渡されたものを引いた名前。渡されなければ前の起動のモデルのままで(本物と同じ)、それもなければ既定のモデル。
 */
export function modelNameOf(
  passed: string | null,
  previous: string | undefined,
  title?: string | null,
): string {
  if (passed !== null) {
    return title === MODEL_MISMATCH_TITLE
      ? FAKE_FALLBACK_MODEL
      : (FAKE_MODEL_NAMES[passed] ?? passed);
  }
  return previous ?? FAKE_DEFAULT_MODEL;
}

/** 修正依頼の実行のセッションが名乗る版。前の回と違う版で、状況のタブの版の変更の添え書きを写すため。 */
export const FAKE_CLAUDE_REVISION_VERSION = "2.1.349";

/**
 * セッションが名乗る版を決める。
 *
 * 修正依頼の実行の最初の呼び出しが始めるセッションだけ、ほかと違う版を名乗る。
 * 続きの呼び出し(PR の文を頼む呼び出しなど)は、セッションの版を引き継ぐので、1つの実行の中で版は変わらない。
 *
 * @param previous 続けるセッション。新しいセッションなら undefined。
 * @param prompt 渡されたプロンプト。
 */
function versionOfSession(
  previous: Session | undefined,
  prompt: string,
): string {
  return (
    previous?.claudeCodeVersion ??
    (isRevisionPrompt(prompt)
      ? FAKE_CLAUDE_REVISION_VERSION
      : FAKE_CLAUDE_VERSION)
  );
}

/**
 * 起動時の `system/init` イベントを作る。
 *
 * ファクトリーが突き合わせる値は、渡された引数と、拡張のフォルダから見つけたものから作る(`domain/extension.ts` の `initMismatches`)。
 *
 * @param sessionId セッションの ID。
 * @param call 読んだ呼び出し。
 * @param found 拡張のフォルダから見つけたもの。
 * @param claudeCodeVersion 名乗る版。
 * @param model この起動が使う、完全なモデルの名前(`modelNameOf`)。
 * @returns 項目名は、本物の claude(2.1.348)と同じ。
 */
export function initEvent(
  sessionId: string,
  call: PrintCall,
  found: Found,
  claudeCodeVersion: string = FAKE_CLAUDE_VERSION,
  model: string = FAKE_DEFAULT_MODEL,
) {
  return {
    type: "system",
    subtype: "init",
    session_id: sessionId,
    claude_code_version: claudeCodeVersion,
    model,
    permissionMode: call.permissionMode,
    tools: [
      ...call.tools,
      ...(call.jsonSchema === null ? [] : [STRUCTURED_OUTPUT_TOOL]),
    ],
    mcp_servers: found.mcpServers.map((name) => ({
      name,
      status: "connected",
    })),
    plugins: found.plugin === null ? [] : [found.plugin],
    skills: [...found.skills],
    agents: [...found.agents],
  };
}

/**
 * 5時間の枠の 34% と週の枠の 4% を使った、上限に達していない `rate_limit_event` を作る。
 *
 * @param nowMs 今の時刻(Unix ミリ秒)。5時間の枠は1時間後に、週の枠は3日後に戻る。
 * @returns 時刻は Unix 秒。
 */
export function rateLimitEvent(nowMs: number) {
  const nowSeconds = Math.floor(nowMs / 1000);
  const fiveHourResetsAt = nowSeconds + FIVE_HOUR_RESET_AFTER_SECONDS;
  return {
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      resetsAt: fiveHourResetsAt,
      rateLimitType: "five_hour",
      unifiedWindows: {
        five_hour: {
          utilization: FIVE_HOUR_UTILIZATION,
          resetsAt: fiveHourResetsAt,
        },
        seven_day: {
          utilization: SEVEN_DAY_UTILIZATION,
          resetsAt: nowSeconds + SEVEN_DAY_RESET_AFTER_SECONDS,
        },
      },
    },
  };
}

/**
 * `result` の `modelUsage` を作る。
 *
 * 本物の claude と同じく、完全な名前をキーにした、セッション全体の使用である。
 * この起動で呼んだモデルの項目だけが、`canonicalModel` を持つ。前の起動から引き継いだ項目は、持たない。
 *
 * @param costs モデルごとの、セッションの合計の金額(米ドル)。使った順。
 * @param current この起動が呼んだモデル。
 */
export function modelUsageOf(
  costs: Readonly<Record<string, number>>,
  current: string,
) {
  return Object.fromEntries(
    Object.entries(costs).map(([name, costUSD]) => [
      name,
      {
        inputTokens: 12,
        outputTokens: 480,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        webSearchRequests: 0,
        costUSD,
        contextWindow: 200000,
        ...(name === current ? { canonicalModel: name } : {}),
      },
    ]),
  );
}

/**
 * 成功の `result` イベントを作る。
 *
 * @param input `totalCostUsd` はセッションの合計。`structuredOutput` は、`--json-schema` を渡されたときだけ値を持つ。
 *   `modelUsage` は、`modelUsageOf` が作った値。
 * @returns `structuredOutput` が null なら、`structured_output` の項目を持たない。
 */
export function resultEvent(input: {
  readonly sessionId: string;
  readonly totalCostUsd: number;
  readonly text: string;
  readonly structuredOutput: unknown;
  readonly modelUsage: ReturnType<typeof modelUsageOf>;
}) {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    session_id: input.sessionId,
    total_cost_usd: input.totalCostUsd,
    result: input.text,
    modelUsage: input.modelUsage,
    ...(input.structuredOutput === null
      ? {}
      : { structured_output: input.structuredOutput }),
  };
}

// サーバーの実装の依頼の文で、タイトルを囲む区切り(`run-work-item-prompts.ts` の `implementPrompt`)。
const TITLE_BLOCK =
  /<work-item-title-([^>\n]+)>\n([\s\S]*?)\n<\/work-item-title-\1>/;

/**
 * 実装を頼むプロンプトから、作業項目の題を取り出す。
 *
 * @param prompt 渡されたプロンプト。
 * @returns 題の区切りの中身。区切りがないか、空なら null。
 */
export function workItemTitle(prompt: string): string | null {
  const title = TITLE_BLOCK.exec(prompt)?.[2]?.trim() ?? "";
  return title === "" ? null : title;
}

// サーバーの確かめの頼みの文(`work-item-readiness-prompts.ts` の `readinessPrompt`)で、説明を囲む区切り。
const DESCRIPTION_BLOCK =
  /<work-item-description-([^>\n]+)>\n([\s\S]*?)\n<\/work-item-description-\1>/;

/**
 * 頼みの文から、作業項目の説明を取り出す。
 *
 * @param prompt 渡されたプロンプト。
 * @returns 説明の区切りの中身。区切りがなければ null。空の説明は空文字。
 */
export function workItemDescription(prompt: string): string | null {
  return DESCRIPTION_BLOCK.exec(prompt)?.[2] ?? null;
}

/** 修正依頼の中身1件への、偽の claude の答えの種類。形は `infrastructure/agent/entry-replies.ts` に合わせる。 */
export type ReplyKind = "fix" | "answer" | "decline";

/**
 * 置き場に残す、セッションごとの値。
 *
 * `replyKinds` は、修正依頼の実行が頼まれた中身ごとの、答えの種類。
 * `replyLocalPath` は、中身ごとに、答えが手元のファイルのパスを案内するか。
 * `afterFix` は、渡した指摘を直す修正の後の再レビューか。直した版を読むので、指摘のない結果を返す。
 * `replyRereview` は、指摘への返信を受けた再レビューか。返信で片づいた指摘の結果を、前の指摘ごとの結果に添えて返す。
 * `preReview` は、PR を作る前に、変更をレビューするセッションか。報告を頼まれたら、見本の報告(`preReviewOutput`)を返す。
 * `requirements` は、実装の前に、要件を書くセッションか。要件を頼まれたら、項目の題に合う見本の要件(`requirementsOutput`)を返す。
 * `design` は、実装の前に、設計を書くセッションか。設計を頼まれたら、見本の設計(`designOutput`)を返す。
 * `designRedo` は、設計のやり直しのセッションか。設計を頼まれたら、書き直した見本の設計(`redoneDesignOutput`)を返す。
 * `claudeCodeVersion` は、セッションが名乗る版(`versionOfSession`)。続きの呼び出しも、同じ版を名乗る。
 * `model` は、最後の呼び出しが使ったモデルの完全な名前。`--model` のない続きの呼び出しは、これを引き継ぐ(本物と同じ)。
 * `modelCosts` は、モデルごとの、セッションの合計の金額。使った順に持つ。
 * `launches` は、セッションを呼び出した回数(今の呼び出しを含む)。モデルを呼んだ記録の見せ方が、題と回数で決まる(`telemetryKindOf`)。
 */
type Session = {
  readonly launches?: number | undefined;
  readonly claudeCodeVersion?: string | undefined;
  readonly model?: string | undefined;
  readonly modelCosts?: Readonly<Record<string, number>> | undefined;
  readonly costUsd: number;
  readonly title: string | null;
  readonly afterFix?: boolean | undefined;
  readonly replyRereview?: boolean | undefined;
  readonly preReview?: boolean | undefined;
  readonly requirements?: boolean | undefined;
  readonly design?: boolean | undefined;
  readonly designRedo?: boolean | undefined;
  readonly replyKinds?: readonly ReplyKind[] | undefined;
  readonly replyLocalPath?: readonly boolean[] | undefined;
};

const sessionSchema = z.object({
  launches: z.number().optional(),
  costUsd: z.number(),
  title: z.string().nullable(),
  afterFix: z.boolean().optional(),
  replyRereview: z.boolean().optional(),
  preReview: z.boolean().optional(),
  requirements: z.boolean().optional(),
  design: z.boolean().optional(),
  designRedo: z.boolean().optional(),
  claudeCodeVersion: z.string().optional(),
  model: z.string().optional(),
  modelCosts: z.record(z.string(), z.number()).optional(),
  replyKinds: z.array(z.enum(["fix", "answer", "decline"])).optional(),
  replyLocalPath: z.array(z.boolean()).optional(),
});

// サーバーの修正依頼の文で、中身を1件ずつ囲む区切り。区切りの名前は、前後で同じ。
const CHANGE_REQUEST_ENTRY =
  /<change-request-([^>\n]+)>\n([\s\S]*?)\n<\/change-request-\1>/g;

/**
 * 修正依頼の実行のプロンプトから、依頼の中身の文を、並び順に取り出す。
 *
 * @param prompt 渡されたプロンプト。
 */
export function revisionEntries(prompt: string): string[] {
  return [...prompt.matchAll(CHANGE_REQUEST_ENTRY)].map(
    (match) => match[2] ?? "",
  );
}

/**
 * 依頼の中身の文から、偽の claude が返す答えの種類を決める。
 *
 * 末尾が「?」か「？」なら質問なので、答える(`answer`)。「書き直」を含めば、大きすぎる頼みとみなして、見送る(`decline`)。ほかは、直す(`fix`)。
 * 見本の依頼の文を、不自然な印なしで書き分けるため、文の形で決める。
 *
 * @param text 依頼の中身の文。
 */
export function replyKindOf(text: string): ReplyKind {
  if (/[?？]\s*$/.test(text)) return "answer";
  return text.includes("書き直") ? "decline" : "fix";
}

// 注文番号の桁数を尋ねる質問と、別のライブラリへの書き直しの頼み。答えは、手元のメモのパスを案内する(`localPathBodies`)。
// 見本の依頼の文を、不自然な印なしで書き分けるため、文の形で決める。
const LOCAL_PATH_QUESTION = /6桁|別のライブラリ/;

/**
 * 依頼の中身の文が、手元のファイルのパスを案内する答えを呼ぶ質問かを答える。
 *
 * ファクトリーが、書き換えられない、手元のパスを含む返信を、止める場面を撮るために使う。
 *
 * @param text 依頼の中身の文。
 */
export function asksForLocalPath(text: string): boolean {
  return LOCAL_PATH_QUESTION.test(text);
}

/**
 * 修正依頼の実行が、コミットしない動き方かを答える。すべての中身が、直さない答え(質問と見送り)のときである。
 *
 * @param kinds 中身ごとの答えの種類。修正依頼の実行でなければ undefined。
 */
export function commitsNothing(
  kinds: readonly ReplyKind[] | undefined,
): boolean {
  return (
    kinds !== undefined &&
    kinds.length > 0 &&
    kinds.every((kind) => kind !== "fix")
  );
}

// サーバーの再レビューの頼みの文(`rereviewPrompt`)のうち、渡した指摘を直す修正の後のものだけが持つ文。
const AFTER_FIX_PROMPT = "指摘を直す修正を PR に push しました";

/**
 * 渡されたプロンプトが、渡した指摘を直す修正の後の、再レビューの頼みかを答える。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isAfterFixPrompt(prompt: string): boolean {
  return REVIEW_PROMPT.test(prompt) && prompt.includes(AFTER_FIX_PROMPT);
}

// サーバーの再レビューの頼みの文(`rereviewPrompt`)のうち、指摘への返信を受けたものだけが持つ文。
const REPLY_REREVIEW_PROMPT =
  "ファクトリーが前のレビューで書いた指摘に、返信がありました";

/**
 * 渡されたプロンプトが、指摘への返信を受けた、再レビューの頼みかを答える。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isReplyRereviewPrompt(prompt: string): boolean {
  return REVIEW_PROMPT.test(prompt) && prompt.includes(REPLY_REREVIEW_PROMPT);
}

/**
 * 呼び出しの後のセッションの値を決める。
 *
 * `result` の金額は、本物と同じく、`--resume` で続けた分を含むセッションの合計にする。
 *
 * @param previous 続けるセッションの値。新しいセッションなら undefined。
 * @param call 呼び出しのうち、種類と題を決める値。
 * @returns 金額はセントで丸める。題は、最初のプロンプトから取ったものを持ち続ける。
 */
export function nextSession(
  previous: Session | undefined,
  call: Pick<PrintCall, "resume" | "jsonSchema" | "prompt"> & {
    /** `--model` で渡されたモデル。省くと、渡されなかったものとして扱う。 */
    readonly model?: string | null;
  },
): Session {
  // 題は、最初のプロンプトから取ったものを持ち続ける。費用は、題ごとに変わることがある。
  const title =
    previous?.title ?? workItemTitle(call.prompt) ?? reviewTitleOf(call.prompt);
  const costs =
    title === STOP_ITEMS.awaitingInput.title
      ? { ...COSTS, ...AWAITING_INPUT_COSTS }
      : title === STOP_ITEMS.checksRepeat.title
        ? { ...COSTS, ...CHECKS_REPEAT_COSTS }
        : COSTS;
  const cost =
    call.jsonSchema !== null
      ? costs.answer
      : call.resume !== null
        ? costs.fix
        : costs.implement;
  // 修正依頼の実行の最初の呼び出しが、中身ごとの答えの種類を決め、答えを頼む呼び出しまで残す。
  const revising = call.jsonSchema === null && isRevisionPrompt(call.prompt);
  const replyKinds = revising
    ? revisionEntries(call.prompt).map(replyKindOf)
    : previous?.replyKinds;
  const replyLocalPath = revising
    ? revisionEntries(call.prompt).map(asksForLocalPath)
    : previous?.replyLocalPath;
  // 呼び出しの金額は、この起動が呼んだモデルの分に足す。前の起動のモデルの分は、そのまま残る。
  const model = modelNameOf(call.model ?? null, previous?.model, title);
  const modelCosts = {
    ...previous?.modelCosts,
    [model]:
      Math.round(((previous?.modelCosts?.[model] ?? 0) + cost) * 100) / 100,
  };
  return {
    launches: (previous?.launches ?? 0) + 1,
    claudeCodeVersion: versionOfSession(previous, call.prompt),
    model,
    modelCosts,
    costUsd: Math.round(((previous?.costUsd ?? 0) + cost) * 100) / 100,
    title,
    ...(previous?.afterFix === true || isAfterFixPrompt(call.prompt)
      ? { afterFix: true }
      : {}),
    ...(previous?.replyRereview === true || isReplyRereviewPrompt(call.prompt)
      ? { replyRereview: true }
      : {}),
    ...(previous?.preReview === true || isPreReviewPrompt(call.prompt)
      ? { preReview: true }
      : {}),
    ...(previous?.requirements === true || isRequirementsPrompt(call.prompt)
      ? { requirements: true }
      : {}),
    ...(previous?.design === true || isDesignPrompt(call.prompt)
      ? { design: true }
      : {}),
    ...(previous?.designRedo === true || isDesignRedoPrompt(call.prompt)
      ? { designRedo: true }
      : {}),
    ...(replyKinds === undefined ? {} : { replyKinds }),
    ...(replyLocalPath === undefined ? {} : { replyLocalPath }),
  };
}

/**
 * PR の題と本文を作る。形は `infrastructure/agent/pr-text.ts` の JSON Schema に合わせる。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 題がなければ、決まった題にする。
 */
export function prText(title: string | null): { title: string; body: string } {
  const name = title ?? FALLBACK_TITLE;
  return {
    title: name,
    body: [
      "## 何を変えたか",
      `${name}。`,
      "## 見てほしい点",
      "なし",
      "## 確認したこと",
      "- ui-check の偽の claude が書いた本文です",
    ].join("\n\n"),
  };
}

// `--json-schema` の形のうち、答え分けに使う項目だけ。
const schemaShape = z.object({ properties: z.record(z.string(), z.unknown()) });

/**
 * 渡された形が、初期設定の項目の PR の文のものかを答える。`reviewPoints` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isSetupPrTextSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success && Object.hasOwn(parsed.data.properties, "reviewPoints")
  );
}

/**
 * 渡された形が、修正依頼の答えのものかを答える。`replies` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isEntryRepliesSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return parsed.success && Object.hasOwn(parsed.data.properties, "replies");
}

// サーバーの答えの頼み(`run-work-item-prompts.ts` の `entryRepliesPrompt`)が、中身の数を書く文。
const ENTRY_COUNT = /修正依頼は(\d+)件あります/;

// 答えの種類ごとの、偽の claude の答えの文。依頼した人に向けた、日本語の平文である。
const REPLY_BODIES = {
  fix: "ご依頼の内容を直して、コミットしました。",
  answer:
    "読んで確かめたところ、意図したとおりの動きです(前の版との違いは、`git log -p` で見ました)。コードは変えていません。",
  decline:
    "この作業項目の範囲を超える大きな変更なので、見送りました。別の作業項目に分けると、安全に進められます。",
} as const satisfies Record<ReplyKind, string>;

// 手元のメモのパスを案内する答え。ユーザー名をパスの1区切りに含み、macOS でも Linux でもホームのフォルダの外なので、書き換えられず、ファクトリーは返信を止める。
// `/home` は、Linux ではホームのフォルダそのものなので使わない。`~` に書き換えられ、返信が書かれてしまう。
// ユーザー名は、サーバーが読む名前(`userInfo()`)と同じである。
function localPathBodies(): {
  readonly answer: string;
  readonly decline: string;
} {
  const user = userInfo().username;
  return {
    answer: `桁数の上限は、手元のメモにまとめてあります。/srv/${user}/notes/orders.md を見てください。コードは変えていません。`,
    decline: `移行の方針は、手元のメモにまとめてあります。/srv/${user}/notes/migration.md を見てください。この項目では見送ります。`,
  };
}

/**
 * 渡された形が、登録の前の確かめの答えのものかを答える。`missing` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isReadinessSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return parsed.success && Object.hasOwn(parsed.data.properties, "missing");
}

/**
 * 登録の前の確かめの答えを作る。形は `infrastructure/agent/readiness.ts` の JSON Schema に合わせる。
 *
 * 題が失敗の見本なら、決まった形でない答えを返す。説明が空か空白だけなら、足りない点を挙げる。ほかは、足りないものなしにする。
 *
 * @param prompt 頼みの文。説明を読む。
 * @param title 作業項目の題。分からなければ null。
 */
export function readinessOutput(prompt: string, title: string | null): unknown {
  if (title === READINESS_FAILED_TITLE) return { answer: "unreadable" };
  const description = workItemDescription(prompt);
  return {
    missing:
      description?.trim() === ""
        ? READINESS_MISSING_TEXTS.map((text) => ({ text }))
        : [],
  };
}

/**
 * 渡された形が、着手の前の、パターンの判断の答えのものかを答える。`openDecisions` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isPatternRoutingSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success && Object.hasOwn(parsed.data.properties, "openDecisions")
  );
}

/**
 * 着手の前の、パターンの判断の答えを作る。形は `infrastructure/agent/pattern-routing.ts` の JSON Schema に合わせる。
 *
 * 説明に「決めること」の節があれば、開いた決めごとがあると答える。終わりの条件は、いつも読み取れたと答える。
 *
 * @param prompt 頼みの文。説明を読む。
 */
export function patternRoutingOutput(prompt: string): unknown {
  const open =
    workItemDescription(prompt)?.includes(ROUTING_OPEN_DECISIONS_HEADING) ===
    true;
  return {
    openDecisions: open,
    unclearDoneCondition: false,
    reason: open ? ROUTING_REASONS.open : ROUTING_REASONS.clear,
  };
}

/**
 * 渡された形が、調査の報告のものかを答える。`conclusion` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isInvestigationReportSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return parsed.success && Object.hasOwn(parsed.data.properties, "conclusion");
}

// サーバーの調査の頼みの文(`run-work-item-investigation-prompts.ts` の `investigationPrompt`)の、最初の文。
const INVESTIGATION_PROMPT = "次の作業項目は、調査です。";

/**
 * 渡されたプロンプトが、調査を頼むものかを答える。調査の頼みの最初の文で始まればそうとみなす。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isInvestigationPrompt(prompt: string): boolean {
  return prompt.startsWith(INVESTIGATION_PROMPT);
}

/**
 * 調査の報告を頼まれたときの、答えの文と、決まった形の答え。
 *
 * 決まった形の報告を持たない題には、形のある答えを返さず、平文だけを返す。ファクトリーは、その平文を結論の欄に入れた報告にする。
 *
 * @param title 作業項目の題。分からなければ null。
 */
export function investigationOutput(title: string | null): {
  readonly text: string;
  readonly structuredOutput: unknown;
} {
  const output = investigationOutputFor(title);
  return output.kind === "structured"
    ? { text: "Done.", structuredOutput: output.report }
    : { text: output.text, structuredOutput: null };
}

/**
 * 渡された形が、レビューの結果のものかを答える。`findings` と `summary` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isReviewReportSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success &&
    Object.hasOwn(parsed.data.properties, "findings") &&
    Object.hasOwn(parsed.data.properties, "summary")
  );
}

/**
 * 渡された形が、コードを動かしてよいかの判断のものかを答える。`safeToExecute` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isReviewTriageSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success && Object.hasOwn(parsed.data.properties, "safeToExecute")
  );
}

// サーバーのレビューの頼みの文(`run-work-item-review-prompts.ts` の `reviewPrompt`)の、最初の文。
const REVIEW_PROMPT = /^次の作業項目は、PR #(\d+) のレビューです。/;

// サーバーの PR 前のレビューの頼みの文(`run-work-item-pre-review-prompts.ts` の `preReviewPrompt`)の、最初の文。
const PRE_REVIEW_PROMPT_START =
  "次の作業項目のために書かれた変更を、別の目で読んで、";

/**
 * 渡されたプロンプトが、PR を作る前に、変更をレビューする頼みかを答える。この頼みは、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isPreReviewPrompt(prompt: string): boolean {
  return prompt.startsWith(PRE_REVIEW_PROMPT_START);
}

// サーバーの要件の頼みの文(`run-work-item-requirements-prompts.ts` の `requirementsPrompt`)の、最初の文。
const REQUIREMENTS_PROMPT_START =
  "次の作業項目を実装する前に、この変更が満たすべきことを、要件として書いてください。";

/**
 * 渡されたプロンプトが、実装の前に、要件を書く頼みかを答える。この頼みは、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isRequirementsPrompt(prompt: string): boolean {
  return prompt.startsWith(REQUIREMENTS_PROMPT_START);
}

/**
 * 渡された形が、要件のものかを答える。`acceptanceCriteria` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isRequirementsSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success &&
    Object.hasOwn(parsed.data.properties, "acceptanceCriteria")
  );
}

// サーバーの設計の頼みの文(`run-work-item-design-prompts.ts` の `designPrompt`)の、最初の文。
const DESIGN_PROMPT_START =
  "次の作業項目を実装する前に、何をどう変えるかを設計してください。";

/**
 * 渡されたプロンプトが、実装の前に、設計を書く頼みかを答える。この頼みは、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isDesignPrompt(prompt: string): boolean {
  return prompt.startsWith(DESIGN_PROMPT_START);
}

// サーバーの設計のやり直しの頼みの文(`designPrompt` の `redo`)にある、決まった文。
const DESIGN_REDO_MARK = "これは、設計のやり直しです。";

/**
 * 渡されたプロンプトが、設計のやり直しの頼みかを答える。この頼みは、設計の頼みの1つである。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isDesignRedoPrompt(prompt: string): boolean {
  return isDesignPrompt(prompt) && prompt.includes(DESIGN_REDO_MARK);
}

/**
 * 渡された形が、設計のものかを答える。`approach` と `openQuestions` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isDesignSchema(jsonSchema: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return (
    parsed.success &&
    Object.hasOwn(parsed.data.properties, "approach") &&
    Object.hasOwn(parsed.data.properties, "openQuestions")
  );
}

// サーバーの、コードを動かして確かめる頼みの文(`reviewExecutePrompt`)の、最初の文。
const REVIEW_EXECUTE_START =
  "コードを動かして、読んで見つけた点を確かめてください。";

/**
 * レビューの頼みの文から、見本の項目の題を取り出す。
 *
 * レビューの頼みの文は、PR の番号を持ち、項目の題を持たない。番号で、見本の項目を引く。
 *
 * @param prompt 渡されたプロンプト。
 * @returns レビューの頼みでなければ、見本にない番号なら null。
 */
export function reviewTitleOf(prompt: string): string | null {
  const number = REVIEW_PROMPT.exec(prompt)?.[1];
  return number === undefined ? null : reviewItemTitleOf(Number(number));
}

/**
 * 渡されたプロンプトが、レビューで読むか、コードを動かして確かめる頼みかを答える。どちらも、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isReviewPrompt(prompt: string): boolean {
  return REVIEW_PROMPT.test(prompt) || prompt.startsWith(REVIEW_EXECUTE_START);
}

/**
 * 作業の呼び出しの種類を決める。
 *
 * @param call 呼び出しのうち、続きかと、プロンプトを決める値。
 * @returns 修正依頼のプロンプトなら `revision`、続きの呼び出しなら `fix`、ほかは `implement`。
 */
export function workFlavorOf(
  call: Pick<PrintCall, "resume" | "prompt">,
): WorkFlavor {
  if (isRevisionPrompt(call.prompt)) return "revision";
  return call.resume === null ? "implement" : "fix";
}

/**
 * 実装の実行が、結果を出さずに終わる題かを答える。ファクトリーは、この実行を `agent_error` で失敗にする。
 *
 * 検証の失敗は、入力待ちとして止まるので、失敗のまま残る見本は、エージェントの異常で作る。
 *
 * @param title 作業項目の題。分からなければ null。
 */
export function stopsWithoutResult(title: string | null): boolean {
  return title === STOP_ITEMS.failed.title;
}

/**
 * 実装の実行が、最後に書く問いを答える。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 問いを書く題なら、その文。ほかは null。
 */
export function askedQuestion(title: string | null): string | null {
  switch (title) {
    case STOP_ITEMS.awaitingInput.title:
      return AWAITING_INPUT_QUESTION;
    case STOP_ITEMS.closingStop.title:
      return CLOSING_STOP_QUESTION;
    default:
      return null;
  }
}

/**
 * 実装の実行が、コミットのメッセージの本文に書く、閉じる語の段落を答える。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 閉じる語を書く題なら、その段落。ほかは null。
 */
export function commitClosingParagraph(title: string | null): string | null {
  return title === STOP_ITEMS.closingStop.title
    ? CLOSING_STOP_COMMIT_CLOSING
    : null;
}

/**
 * 実装の実行が、変更は要らないと結論する題の、最後に書く文を答える。この題の実行は、何もコミットしない。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 結論を書く題なら、その文。ほかは null。
 */
export function noChangeConclusion(title: string | null): string | null {
  return title === null ? null : (NO_CHANGE_CONCLUSIONS[title] ?? null);
}

/**
 * 修正依頼の答えを作る。形は `infrastructure/agent/entry-replies.ts` の JSON Schema に合わせる。
 *
 * @param prompt 答えの頼みの文。中身の数を読む。読めなければ1件とみなす。
 * @param kinds 中身ごとの答えの種類。足りない分は「直した」とする。
 * @param localPath 中身ごとに、質問への答えか見送りが、手元のファイルのパスを案内するか。足りない分は案内しない。
 */
export function entryReplies(
  prompt: string,
  kinds: readonly ReplyKind[] = [],
  localPath: readonly boolean[] = [],
): {
  replies: { entry: number; kind: ReplyKind; body: string }[];
} {
  const count = Number(ENTRY_COUNT.exec(prompt)?.[1] ?? 1);
  return {
    replies: Array.from({ length: count }, (_, index) => {
      const kind = kinds[index] ?? "fix";
      const body =
        kind !== "fix" && localPath[index] === true
          ? localPathBodies()[kind]
          : REPLY_BODIES[kind];
      return { entry: index + 1, kind, body };
    }),
  };
}

/**
 * 初期設定の項目で、偽の claude が書く設定のファイルの中身。
 *
 * コマンドは、見本の origin の中で流して通る `git` のものだけにする。依存を入れるコマンドは、見本の origin にないので使わない。
 * どの検証も、何も確かめないコマンドとして返されない(`git diff` と `git status` は使わない)。
 *
 * @returns `.afk-factory/config.json` の中身。
 */
export function setupConfigFile(): string {
  return `${JSON.stringify(
    {
      setup: ["git --version"],
      checks: [
        {
          name: "tracked",
          run: "git ls-files --error-unmatch README.md ui-check-agent.json",
        },
        { name: "head", run: "git rev-parse --verify HEAD" },
      ],
      prTemplate: null,
      protectedPaths: [".github/**"],
    },
    null,
    2,
  )}\n`;
}

/**
 * 初期設定の項目の、PR の題と本文と、判断が要る点と、入れなかったコマンドを作る。形は `infrastructure/agent/pr-text.ts` の `SETUP_PR_TEXT_FORMAT` の JSON Schema に合わせる。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 題がなければ、決まった題にする。
 */
export function setupPrText(title: string | null) {
  return {
    ...prText(title),
    reviewPoints: [
      "検証は、リポジトリが持つ道具だけで流せるものにしました。ビルドを足すかを決めてください。",
    ],
    excluded: [
      {
        run: "bun run deploy",
        reason: "本番の secrets が要り、CI でだけ動くため",
      },
    ],
  };
}

/**
 * この名前のファイルが置き場にあるあいだ、偽の claude は、修正依頼の実行で、止められるまで待つ。
 *
 * 修正の実行が進行中のまま残る画面を撮るために、見本の流れが、最後に置く。それまでの修正の実行は、ふつうにコミットして終わる。
 */
export const REVISION_SLEEP_FILE = "revision-sleep";

// サーバーの修正依頼の文(`run-work-item-prompts.ts` の `revisionPrompt`)で、依頼を囲む区切り。
const CHANGE_REQUEST_BLOCK = /<change-request-[^>\n]+>/;

/**
 * 渡されたプロンプトが、修正依頼の実行のものかを答える。依頼を囲む区切りがあればそうとみなす。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isRevisionPrompt(prompt: string): boolean {
  return CHANGE_REQUEST_BLOCK.test(prompt);
}

/** 動き方が `setup` のときに、偽の claude が足す設定のファイルの置き場。 */
const UI_CHECK_CONFIG = ".afk-factory/config.json";

/** 動き方が `workflow` のときに、偽の claude が書き換えるワークフロー。見本の origin が最初から持つ。 */
export const UI_CHECK_WORKFLOW = ".github/workflows/ci.yml";

/**
 * ワークフローの末尾に、secrets を使うステップを1つ足す。push の前に、ワークフローの変更で止まる見本を作るため。
 *
 * @param text 今のワークフローの中身。最後のジョブの `steps` で終わること。
 * @returns ステップを足した中身。
 */
export function editWorkflow(text: string): string {
  return `${text.trimEnd()}\n${[
    "      - name: Deploy the preview",
    "        run: ./scripts/deploy.sh",
    "        env:",
    "          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}",
  ].join("\n")}\n`;
}

// `setup` は、初期設定の項目で、設定のファイルを足してコミットする。
const modeSchema = z.object({
  mode: z.enum(["commit", "sleep", "workflow", "setup"]),
});

const mcpConfigSchema = z.object({
  mcpServers: z.record(z.string(), z.unknown()).default({}),
});

const pluginSchema = z.object({ name: z.string() });

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await Bun.file(path).text());
}

// 拡張のフォルダから、`system/init` に現れるものを見つける。
async function discover(call: PrintCall): Promise<Found> {
  const mcpServers =
    call.mcpConfig === null
      ? []
      : Object.keys(
          mcpConfigSchema.parse(await readJson(call.mcpConfig)).mcpServers,
        );
  const dir = call.pluginDir;
  const manifest =
    dir === null ? null : join(dir, ".claude-plugin", "plugin.json");
  if (dir === null || manifest === null || !existsSync(manifest)) {
    return { mcpServers, plugin: null, skills: [], agents: [] };
  }
  const { name } = pluginSchema.parse(await readJson(manifest));
  const entries = (folder: string) =>
    existsSync(join(dir, folder))
      ? readdirSync(join(dir, folder), { withFileTypes: true })
      : [];
  return {
    mcpServers,
    plugin: { name, path: dir },
    skills: entries("skills")
      .filter(
        (entry) =>
          entry.isDirectory() &&
          existsSync(join(dir, "skills", entry.name, "SKILL.md")),
      )
      .map((entry) => `${name}:${entry.name}`),
    agents: entries("agents")
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => `${name}:${entry.name.slice(0, -".md".length)}`),
  };
}

function emit(event: unknown): void {
  console.log(JSON.stringify(event));
}

/**
 * レビューで、エージェントが読む道具を呼んだ印。本物の claude の stream-json と同じ形で、呼び出しと結果が対になる。
 *
 * assistant の行の `message.content[]` に `tool_use`(`id`、`name`、`input`)が、user の行の `message.content[]` に `tool_result`(`tool_use_id`)が入る。
 * 作業のフォルダの中の `README.md` を `Read` で、作業のフォルダを `Grep` で、GitHub を読む道具で `get_pull_request` を、読む。
 * ファクトリーの読んだ場所の確かめが、読む道具の2回(`Read`、`Grep`)を数え、外を読んだ数は 0 になる。
 * `outside` が真なら、作業のフォルダの外のファイル(`/etc/hosts`)も `Read` で読み、外を読んだ数は 1 になる。
 *
 * @param cwd 作業のフォルダ。
 * @param outside 作業のフォルダの外も読むか。
 */
export function reviewReadEvents(
  cwd: string,
  outside = false,
): readonly unknown[] {
  const calls = [
    ...(outside
      ? [
          {
            id: "toolu_fake_outside",
            name: "Read",
            input: { file_path: "/etc/hosts" },
          },
        ]
      : []),
    {
      id: "toolu_fake_read",
      name: "Read",
      input: { file_path: join(cwd, "README.md") },
    },
    {
      id: "toolu_fake_grep",
      name: "Grep",
      input: { pattern: "TODO", path: cwd },
    },
    {
      id: "toolu_fake_github",
      name: "mcp__afk-github__get_pull_request",
      input: { number: 1 },
    },
  ];
  return calls.flatMap((call) => [
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", ...call }],
      },
    },
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: call.id, content: "(fake)" },
        ],
      },
    },
  ]);
}

function git(args: readonly string[]): void {
  // PATH の先頭の git の包みを通す。利用者の git の設定を読ませないため。
  const result = Bun.spawnSync(["git", ...args], {
    stdout: "ignore",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.toString()}`);
  }
}

// 1行のファイルを足して、末尾の行を付けてコミットする。危険度の見本の題は、ほかのファイルも足す(`risk-fixtures.ts`)。
async function commit(title: string | null): Promise<void> {
  const folder = "ui-check-changes";
  const count = existsSync(folder) ? readdirSync(folder).length : 0;
  const file = join(folder, `${count + 1}.md`);
  await Bun.write(file, `- ${title ?? FALLBACK_TITLE}\n`);
  git(["add", "--", file]);
  // 危険度の見本の題と、入力待ちの見本の題は、同じコミットに、ほかのファイルも足す。
  for (const extra of [
    ...riskFilesFor(title),
    ...awaitingInputFilesFor(title),
  ]) {
    await Bun.write(extra.path, extra.text);
    git(["add", "--", extra.path]);
  }
  const closing = commitClosingParagraph(title);
  git([
    "commit",
    "--quiet",
    "-m",
    title ?? FALLBACK_TITLE,
    ...(closing === null ? [] : ["-m", closing]),
    "-m",
    COMMIT_TRAILER,
  ]);
}

// ワークフローを書き換えて、末尾の行を付けてコミットする。
async function commitWorkflow(title: string | null): Promise<void> {
  const text = await Bun.file(UI_CHECK_WORKFLOW).text();
  await Bun.write(UI_CHECK_WORKFLOW, editWorkflow(text));
  git(["add", "--", UI_CHECK_WORKFLOW]);
  git([
    "commit",
    "--quiet",
    "-m",
    title ?? FALLBACK_TITLE,
    "-m",
    COMMIT_TRAILER,
  ]);
}

// 設定のファイルを足して、末尾の行を付けてコミットする。
async function commitSetup(title: string | null): Promise<void> {
  await Bun.write(UI_CHECK_CONFIG, setupConfigFile());
  git(["add", "--", UI_CHECK_CONFIG]);
  git([
    "commit",
    "--quiet",
    "-m",
    title ?? FALLBACK_TITLE,
    "-m",
    COMMIT_TRAILER,
  ]);
}

// `--json-schema` を渡された呼び出しの、構造化した答え。形を渡されていなければ null。
// `viaTool` は、答えを出す道具(`StructuredOutput`)を呼んだ印を、作業ログに残すか。PR の文を頼む呼び出しだけ、残す。
// ほかの呼び出し(調査、レビュー、確かめ、修正依頼の答え)の作業ログは、起動と終了の行だけである。
function structuredAnswer(
  call: PrintCall,
  session: Session,
  investigation: ReturnType<typeof investigationOutput> | undefined,
): { readonly value: unknown; readonly viaTool: boolean } {
  if (investigation !== undefined) {
    return { value: investigation.structuredOutput, viaTool: false };
  }
  const schema = call.jsonSchema;
  if (schema === null) return { value: null, viaTool: false };
  if (isRequirementsSchema(schema)) {
    return { value: requirementsOutput(session.title), viaTool: false };
  }
  if (isDesignSchema(schema)) {
    return {
      value:
        session.designRedo === true ? redoneDesignOutput() : designOutput(),
      viaTool: false,
    };
  }
  if (isReviewTriageSchema(schema)) {
    return { value: reviewTriageFor(session.title), viaTool: false };
  }
  if (isReviewReportSchema(schema)) {
    return {
      value:
        session.preReview === true
          ? preReviewOutput()
          : reviewOutputFor(
              session.title,
              session.afterFix === true,
              session.replyRereview === true,
            ),
      viaTool: false,
    };
  }
  if (isPatternRoutingSchema(schema)) {
    return { value: patternRoutingOutput(call.prompt), viaTool: false };
  }
  if (isReadinessSchema(schema)) {
    return {
      value: readinessOutput(call.prompt, session.title),
      viaTool: false,
    };
  }
  if (isEntryRepliesSchema(schema)) {
    return {
      value: entryReplies(
        call.prompt,
        session.replyKinds,
        session.replyLocalPath,
      ),
      viaTool: false,
    };
  }
  return {
    value: isSetupPrTextSchema(schema)
      ? setupPrText(session.title)
      : prText(session.title),
    viaTool: true,
  };
}

async function main(): Promise<void> {
  const [stateDir = "", ...args] = Bun.argv.slice(2);
  const call = parseClaudeArgs(args);
  if (call.kind === "auth_status") {
    const expiresAt = new Date(Date.now() + LOGIN_DAYS * 24 * 60 * 60 * 1000);
    emit({ loggedIn: true, loginExpiresAt: expiresAt.toISOString() });
    return;
  }

  const sessionId = call.resume ?? crypto.randomUUID();
  const sessionFile = join(stateDir, "sessions", `${sessionId}.json`);
  const previous = existsSync(sessionFile)
    ? sessionSchema.parse(await readJson(sessionFile))
    : undefined;
  const session = nextSession(previous, call);
  await Bun.write(sessionFile, JSON.stringify(session));
  // この起動の、モデルを呼んだ記録を送る。費用は、この呼び出しの増え分である(`result` の金額は、続けた分を含む合計)。
  const postLaunchTelemetry = () =>
    postTelemetry(
      process.env,
      telemetryBody({
        title: session.title,
        launch: session.launches ?? 1,
        costUsd:
          Math.round((session.costUsd - (previous?.costUsd ?? 0)) * 100) / 100,
        at: new Date(),
      }),
    );

  // 止められるまで待つ起動は、`system/init` を書く前に、記録を送る。見本の流れは、`system/init` が届いてから止める項目がある。
  // 記録を後に送ると、`system/init` が届いた直後に止めたとき、記録が届くかが撮るたびに変わり、統計の「モデル」のタブの数が動く。
  // 本物の claude は、動いている間に記録を送るので、動いている起動が、記録をすでに持つ状態にもなる。作業ログは、動いている起動の内訳を出さない。
  // 修正依頼の実行は、見本の流れが置いた印があるときだけ待つ。
  const revisionSleeps =
    call.jsonSchema === null &&
    isRevisionPrompt(call.prompt) &&
    existsSync(join(stateDir, REVISION_SLEEP_FILE));
  const mode =
    call.jsonSchema === null
      ? modeSchema.parse(await readJson("ui-check-agent.json")).mode
      : undefined;
  const sleeps = mode === "sleep" || revisionSleeps;
  if (sleeps) await postLaunchTelemetry();

  emit({
    ...initEvent(
      sessionId,
      call,
      await discover(call),
      session.claudeCodeVersion,
      session.model,
    ),
    written_at: new Date().toISOString(),
  });
  emit(rateLimitEvent(Date.now()));
  // レビューの読みの呼び出しは、読む道具を呼んだ印を出す。印を出さない題は、読んだ場所を確かめられない。
  const readTitle = reviewTitleOf(call.prompt);
  if (readTitle !== null && !reviewReadsNothing(readTitle)) {
    for (const event of reviewReadEvents(
      process.cwd(),
      reviewReadsOutside(readTitle),
    )) {
      emit(event);
    }
  }
  if (call.jsonSchema === null) {
    // 調査とレビューと PR 前のレビューと要件と設計は、作業ログに書く道具を呼ばない。ほかの作業の呼び出しは、作業ログの画面のために書く。
    // 止められるまで待つ呼び出しは、最後の道具の結果を返さないまま待つ。
    if (
      !isInvestigationPrompt(call.prompt) &&
      !isReviewPrompt(call.prompt) &&
      !isPreReviewPrompt(call.prompt) &&
      !isRequirementsPrompt(call.prompt) &&
      !isDesignPrompt(call.prompt)
    ) {
      for (const line of workLines({
        title: session.title,
        flavor: workFlavorOf(call),
        pending: sleeps,
        question: askedQuestion(session.title),
        now: new Date(),
      })) {
        emit(line);
      }
    }
    if (sleeps) {
      // 止められるまで待つ。サーバーがプロセスグループごと止めたかを、ui-check が pid で確かめる。
      await Bun.write(join(stateDir, "sleeping", String(process.pid)), "");
      setInterval(() => {}, 2 ** 31 - 1);
      return;
    }
    // 結果を出さずに終わる題は、コミットもしない。claude が異常で終わった形にする。
    if (stopsWithoutResult(session.title)) {
      console.error("fake claude: stopped without a result");
      process.exit(1);
    }
    // 調査とレビューと PR 前のレビューと要件と設計は、コードを変えない。動き方によらず、コミットしない。
    if (
      isInvestigationPrompt(call.prompt) ||
      isReviewPrompt(call.prompt) ||
      isPreReviewPrompt(call.prompt) ||
      isRequirementsPrompt(call.prompt) ||
      isDesignPrompt(call.prompt)
    ) {
      // 何もしない。
    } else if (mode === "workflow") await commitWorkflow(session.title);
    else if (mode === "setup") await commitSetup(session.title);
    else if (
      !commitsNothing(session.replyKinds) &&
      noChangeConclusion(session.title) === null
    ) {
      await commit(session.title);
    }
  }
  // 調査の報告を頼む呼び出しは、見本の報告で答える。形のない報告の題には、平文だけを返す。
  const investigation =
    call.jsonSchema !== null && isInvestigationReportSchema(call.jsonSchema)
      ? investigationOutput(session.title)
      : undefined;
  const answer = structuredAnswer(call, session, investigation);
  // PR の文を頼む呼び出しは、答えを出す道具の呼び出しも、作業ログに残す。
  if (answer.viaTool) {
    for (const line of structuredOutputLines({
      output: answer.value,
      now: new Date(),
    })) {
      emit(line);
    }
  }
  // モデルを呼んだ記録を、起動の終わりの前に送る。本物の claude も、終わる前に送り終える。
  await postLaunchTelemetry();
  emit({
    ...resultEvent({
      sessionId,
      totalCostUsd: session.costUsd,
      text:
        investigation?.text ??
        (isInvestigationPrompt(call.prompt)
          ? investigationWorkText(session.title)
          : // 問いを書く題は、どの呼び出しも最後の文が問いになる。直しの呼び出しの後にも、問いが最後の文として残るようにするため。
            (askedQuestion(session.title) ??
            noChangeConclusion(session.title) ??
            "Done.")),
      structuredOutput: answer.value,
      modelUsage: modelUsageOf(
        session.modelCosts ?? {},
        session.model ?? FAKE_DEFAULT_MODEL,
      ),
    }),
    written_at: new Date().toISOString(),
  });
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
