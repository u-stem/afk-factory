/**
 * PATH の先頭に置く、偽の claude。`bun preview` と e2e が使う。
 *
 * `fakes.ts` が書き出すシェルの包みから、`bun fake-claude.ts <置き場> <claude の引数>` で動く。
 * 置き場には、セッションごとの金額と題、眠っている自分の pid を書く。
 * 作業の呼び出し(レビューではなく、`--json-schema` もない呼び出し)は、作業ログの画面で読めるよう、文、考え、道具の呼び出しを書く(`work-log-fixtures.ts`)。止められるまで待つ呼び出しは、道具の結果を返さないまま待つ。
 * PR の文を頼む呼び出しのうち、形を渡されたものは、答えを出す道具(`StructuredOutput`)を呼んだ印も書く。
 * 作業と同じ道具で、道具の呼び出しを断る設定のファイルを渡されたもの(`answersInText`)は、作業も道具の呼び出しもせず、頼む文に合わせた文で答える(`textAnswer`)。
 * 修正依頼の答え、PR の本文だけ、レビューの判断と報告には、`json` の囲み1つで、形を渡された呼び出しと同じ答えを返す。PR の文には、題と本文を分けた文で答える(`prTextAnswer`)。
 * 起動の印と終わりの印には、作業ログが読む時刻(`written_at`)を足す。
 * 終わりの印の前に、モデルを呼んだ記録(`telemetry-fixtures.ts`)を、環境変数が指す送り先へ送る。送り先がなければ、送らない。止められるまで待つ呼び出しは、待つ前に送る(動いている起動が、記録をすでに持つ形にする)。
 * 修正依頼の実行(プロンプトに依頼の区切りがある呼び出し)は、ふつうにコミットする。
 * ただし、依頼の中身が、質問(末尾が「?」)か、書き直しの頼み(「書き直」を含む)だけのときは、コミットしない(`replyKindOf`)。
 * `--json-schema` が修正依頼の答えの形なら、中身ごとに答える。質問には「回答」、書き直しの頼みには「見送り」、ほかには「修正」を返す。
 * 登録の前の確かめの形(`missing` を持つ形)なら、説明を読んで答える(`readinessOutput`)。説明が空なら足りない点を2つ、ほかは足りないものなしを返す。
 * PR の本文の主張の判定の形(`claims` を持つ形)なら、主張を1つも挙げない。題が `CLAIM_CONTRADICTED.title` のタスクの本文だけは、足された文を引いて1件挙げる(`claimJudgeOutput`)。
 * PR の本文だけを頼む形(`prBody` を持ち、`replies` を持たない形)なら、本文を返す。
 * PR を作る前に変更を読む頼み(`preReviewPrompt`)は、レビューと同じく、コミットしない。
 * 要件と設計を考える頼み(`requirementsPrompt` と `designPrompt`)も、読むだけなので、コミットしない。
 * 要件の形(`acceptanceCriteria` を持つ形)と設計の形(`approach` を持つ形)と、その文の答えには、決まった要件と設計を返す。
 * パターンの判断の形(`largeChange` を持つ形)は、題が `LARGE_CHANGE_TITLE` のタスクだけを、大きいと答える。
 * CI の失敗の原因を分ける形(`jobs` を持つ形)には、頼みの文にある番号のジョブを、どれも決められないと答える(`ciDiagnosisOutput`)。
 * PR の文の形(`title` と `body` を持ち、`reviewPoints` を持たない形)なら、PR の題と本文を返す。
 * 上のどれでもない形は、答えを作らず 2 で終わる。
 * `--system-prompt-file` を渡された呼び出しは、アシスタントへの質問として、書きかけの文字と道具の呼び出しを、間を空けて出す(`assistant-fixtures.ts`)。作業もコミットもしない。
 * サーバーの `claude-login.ts` と `claude-runner.ts` と `assistant-runner.ts` が渡す引数だけをまねる。ほかの呼び出しは、気づけるように 2 で終わる。
 */

import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { COORDINATION_OPENING } from "@/server/application/run-work-item-coordination-prompts";
import { PRE_REVIEW_OPENING } from "@/server/application/run-work-item-pre-review-prompts";
import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";
import {
  ASSISTANT_TOOLS,
  assistantToolName,
} from "@/server/domain/assistant-tools";
import { SETTINGS_DENY_TOOLS_FILE } from "@/server/domain/extension";
import {
  PR_TEXT_BODY_MARKER,
  PR_TEXT_TITLE_MARKER,
} from "@/server/domain/pr-text-answer";

import {
  assistantAnswerText,
  type AssistantStep,
  assistantSteps,
} from "./assistant-fixtures";
import { CLAIM_CONTRADICTED } from "./claim-fixtures";
import {
  reviewItemTitleOf,
  reviewOutputFor,
  reviewTriageFor,
} from "./review-fixtures";
import { CHECKS_REPEAT } from "./stop-fixtures";
import { postTelemetry, telemetryBody } from "./telemetry-fixtures";
import {
  structuredOutputLines,
  type WorkFlavor,
  workLines,
} from "./work-log-fixtures";

// 引数の名前の一覧は、3つの集まりに分ける。`claudeArgs`(`claude-runner.ts`)と `assistantArgs`(`assistant-runner.ts`)が渡す引数を合わせたものと、過不足なく同じになる。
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
  "--allowedTools",
  "--system-prompt-file",
]);

/** 値を取らない引数。 */
export const BOOLEAN_FLAGS = new Set([
  "-p",
  "--verbose",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--include-partial-messages",
  "--disable-slash-commands",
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

// アシスタントの答えの、文字と文字の間のミリ秒。足されていく様子が、画面で見える長さにする。
const ASSISTANT_STEP_MS = 60;

// ログインの期限までの日数。
const LOGIN_DAYS = 20;

const FALLBACK_TITLE = "偽の claude の変更";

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
  /** `--settings` で渡された設定のファイル。渡されなければ null。 */
  readonly settings: string | null;
  /** `--system-prompt-file` を渡されたか。アシスタントの起動だけが渡す。 */
  readonly answersQuestion: boolean;
  readonly prompt: string;
};

/**
 * 道具の呼び出しを断る設定のファイル(`SETTINGS_DENY_TOOLS_FILE`)を渡された、文で答える呼び出しか。
 *
 * 作業か読むだけの起動と同じ道具で起動しても、コミットも道具の呼び出しもせず、結果の文で答える。PR の文と、レビューの判断と報告などを頼む呼び出しである。
 *
 * @param call 読んだ呼び出し。
 */
export function answersInText(call: Pick<PrintCall, "settings">): boolean {
  return call.settings?.endsWith(`/${SETTINGS_DENY_TOOLS_FILE}`) === true;
}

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
    settings: values.get("--settings") ?? null,
    answersQuestion: values.has("--system-prompt-file"),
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
 * モデルの完全な名前を決める。
 *
 * @param passed `--model` で渡された値。渡されなければ null。
 * @param previous 続けるセッションが前の起動で使ったモデル。新しいセッションなら undefined。
 * @returns 渡されたものを引いた名前。渡されなければ前の起動のモデルのままで(本物と同じ)、それもなければ既定のモデル。
 */
export function modelNameOf(
  passed: string | null,
  previous: string | undefined,
): string {
  if (passed !== null) return FAKE_MODEL_NAMES[passed] ?? passed;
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
      ...(call.answersQuestion ? ASSISTANT_TOOLS.map(assistantToolName) : []),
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
 * 実装を頼むプロンプトから、タスクの題を取り出す。
 *
 * @param prompt 渡されたプロンプト。
 * @returns 題の区切りの中身。区切りがないか、空なら null。
 */
export function workItemTitle(prompt: string): string | null {
  const title = TITLE_BLOCK.exec(prompt)?.[2]?.trim() ?? "";
  return title === "" ? null : title;
}

/** 修正依頼の中身1件への、偽の claude の答えの種類。形は `infrastructure/agent/entry-replies.ts` に合わせる。 */
export type ReplyKind = "fix" | "answer" | "decline";

/**
 * 置き場に残す、セッションごとの値。
 *
 * `replyKinds` は、修正依頼の実行が頼まれた中身ごとの、答えの種類。
 * `replyLocalPath` は、中身ごとに、答えが手元のファイルのパスを案内するか。
 * `replyRereview` は、指摘への返信を受けた再レビューか。返信で片づいた指摘の結果を、前の指摘ごとの結果に添えて返す。
 * `claudeCodeVersion` は、セッションが名乗る版(`versionOfSession`)。続きの呼び出しも、同じ版を名乗る。
 * `model` は、最後の呼び出しが使ったモデルの完全な名前。`--model` のない続きの呼び出しは、これを引き継ぐ(本物と同じ)。
 * `modelCosts` は、モデルごとの、セッションの合計の金額。使った順に持つ。
 */
type Session = {
  readonly claudeCodeVersion?: string | undefined;
  readonly model?: string | undefined;
  readonly modelCosts?: Readonly<Record<string, number>> | undefined;
  readonly costUsd: number;
  readonly title: string | null;
  readonly replyRereview?: boolean | undefined;
  readonly replyKinds?: readonly ReplyKind[] | undefined;
  readonly replyLocalPath?: readonly boolean[] | undefined;
};

const sessionSchema = z.object({
  costUsd: z.number(),
  title: z.string().nullable(),
  replyRereview: z.boolean().optional(),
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
 * ファクトリーが、書き換えられない、手元のパスを含む返信を、止める場面を作るために使う。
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

// サーバーの再レビューの頼みの文(`rereviewPrompt`)のうち、指摘への返信を受けたものだけが持つ文。
const REPLY_REREVIEW_PROMPT =
  "ファクトリーが前のレビューで書いた指摘に、返信がありました";

/**
 * 渡されたプロンプトが、指摘への返信を受けた、再レビューの頼みかを答える。
 *
 * @param prompt 渡されたプロンプト。
 */
function isReplyRereviewPrompt(prompt: string): boolean {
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
    /** `--settings` で渡された設定のファイル。省くと、渡されなかったものとして扱う。 */
    readonly settings?: string | null;
  },
): Session {
  // 形を渡された呼び出しと、文で答える呼び出しは、答えだけを書く。作業ではない。
  const answers =
    call.jsonSchema !== null ||
    answersInText({ settings: call.settings ?? null });
  // 題は、最初のプロンプトから取ったものを持ち続ける。費用は、題ごとに変わることがある。
  const title =
    previous?.title ??
    // レビューの頼みは、PR を作ったタスクの題を、区切りに入れて持つことがある。レビューのタスクの題は、PR の番号から引く。
    (REVIEW_PROMPT.test(call.prompt)
      ? reviewTitleOf(call.prompt)
      : workItemTitle(call.prompt));
  const costs =
    title === CHECKS_REPEAT.title
      ? { ...COSTS, ...CHECKS_REPEAT.costs }
      : COSTS;
  const cost = answers
    ? costs.answer
    : call.resume !== null
      ? costs.fix
      : costs.implement;
  // 修正依頼の実行の最初の呼び出しが、中身ごとの答えの種類を決め、答えを頼む呼び出しまで残す。
  const revising = !answers && isRevisionPrompt(call.prompt);
  const replyKinds = revising
    ? revisionEntries(call.prompt).map(replyKindOf)
    : previous?.replyKinds;
  const replyLocalPath = revising
    ? revisionEntries(call.prompt).map(asksForLocalPath)
    : previous?.replyLocalPath;
  // 呼び出しの金額は、この起動が呼んだモデルの分に足す。前の起動のモデルの分は、そのまま残る。
  const model = modelNameOf(call.model ?? null, previous?.model);
  const modelCosts = {
    ...previous?.modelCosts,
    [model]:
      Math.round(((previous?.modelCosts?.[model] ?? 0) + cost) * 100) / 100,
  };
  return {
    claudeCodeVersion: versionOfSession(previous, call.prompt),
    model,
    modelCosts,
    costUsd: Math.round(((previous?.costUsd ?? 0) + cost) * 100) / 100,
    title,
    ...(previous?.replyRereview === true || isReplyRereviewPrompt(call.prompt)
      ? { replyRereview: true }
      : {}),
    ...(replyKinds === undefined ? {} : { replyKinds }),
    ...(replyLocalPath === undefined ? {} : { replyLocalPath }),
  };
}

/**
 * 文で答える呼び出し(`answersInText`)の、結果の文を作る。題と本文は、`prText` と同じである。
 *
 * 形は、PR の文を頼む文(`prTextPrompt`)が決めた、題と本文を分ける行である。
 *
 * @param title タスクの題。分からなければ null。
 */
export function prTextAnswer(title: string | null): string {
  const text = prText(title);
  return [
    PR_TEXT_TITLE_MARKER,
    text.title,
    PR_TEXT_BODY_MARKER,
    text.body,
  ].join("\n");
}

// 本文だけを頼む文の書き出し(`run-work-item-prompts.ts` の `prBodyPrompt`)。
const PR_BODY_ALONE_START =
  "作業は終わりました。修正依頼への答えは、書かなくてかまいません。";

// 調査の報告を頼む文の一文(`run-work-item-investigation-prompts.ts` の `reportPrompt`)。
const REPORT_ASKED = /次に、調査の報告を、決まった形の JSON で書いてください/;

// 監査のタスクの題の始まり(`src/server/domain/merged-audit.ts` の `mergedAuditText`)。
const AUDIT_TITLE_START = "マージ済みの PR の監査: ";

/** 偽の claude の監査が見つける、プロダクトの不具合の題。ファクトリーが、この題で、直すタスクを足す。 */
export const FAKE_DEFECT_TITLE = "在庫が0件のとき、注文できてしまう";

/**
 * 偽の claude が書く、調査の報告。形は `infrastructure/investigation-report.ts` に合わせる。
 *
 * 監査だけは、プロダクトの不具合を1件見つける。ほかの調査は、問題を見つけない。
 *
 * @param title タスクの題。分からなければ null。
 */
export function investigationReportFor(title: string | null) {
  const report = {
    overview: "偽の claude が調べました。",
    confidence: "high",
    confidenceReason: "偽の claude が、動かして確かめたため",
    scope: ["`src/` を読んだ"],
    unverified: [],
    nextSteps: [],
  } as const;
  return title?.startsWith(AUDIT_TITLE_START) === true
    ? {
        ...report,
        conclusion: "指摘あり。プロダクトの不具合を1件見つけました。",
        findings: [
          {
            title: `【中】${FAKE_DEFECT_TITLE}`,
            body: "防げた段: レビュー\n直す所: プロダクトのコード\n提案: なし\n観点: なし\n\n在庫のない商品を買った人に、品物が届きません。",
            references: ["src/stock.ts:1"],
          },
        ],
      }
    : {
        ...report,
        conclusion: "問題なし。聞かれたとおりに動いていました。",
        findings: [],
      };
}

// コードを動かしてよいかの判断を頼む文の一文(`run-work-item-review-prompts.ts` の `triagePrompt`)。
const TRIAGE_ASKED =
  /この Mac で動かして確かめてよいかを、決まった形の JSON で答えてください/;

// レビューの報告を頼む文の一文。PR のレビュー(`reviewReportPrompt`)と、PR 前のレビュー(`preReviewReportPrompt`)が、同じ文を使う。
const REVIEW_REPORT_ASKED =
  /次に、レビューの報告を、決まった形の JSON で書いてください/;

// サーバーの要件と設計を考える頼みの文(`requirementsPrompt`、`designPrompt`)と、設計を反証させる頼みの文(`refutationPrompt`)と、画面のモックアップの材料を読ませる頼みの文(`mockupPrompt`)の、最初の文。
const DOCUMENT_READ_STARTS = [
  "次のタスクを実装する前に、この変更が満たすべきことを、要件として書いてください。",
  "次のタスクを実装する前に、何をどう変えるかを設計してください。",
  "別のエージェントが、次のタスクの設計を書きました。",
  "設計は記録しました。",
] as const;

// サーバーの要件と設計を書かせる頼みの文(`requirementsReportPrompt`、`designReportPrompt`)の一文。
const REQUIREMENTS_ASKED = /要件を、決まった形の JSON で書いてください/;
const DESIGN_ASKED = /設計を、決まった形の JSON で書いてください/;

// 設計への反論を書かせる頼みの文(`refutationReportPrompt`)の一文。
const OBJECTIONS_ASKED = /反論を、決まった形の JSON で書いてください/;

/** 偽の claude が書く、設計への反論。いつも反論なしなので、設計のエージェントは、反論への答えを頼まれない。 */
const FAKE_OBJECTIONS = { objections: [] } as const;

// 画面のモックアップを書かせる頼みの文(`mockupReportPrompt`)の一文。
const MOCKUP_ASKED = /画面のモックアップを、決まった形の JSON で書いてください/;

/** 偽の claude が書く、画面のモックアップ。形は `infrastructure/design-mockup-format.ts` に合わせる。 */
export const FAKE_MOCKUP = {
  html: "<!doctype html><title>在庫の数の見本</title><h1>在庫の数の見本</h1><p>行の右端に、在庫の数が出ます。</p>",
  reason: null,
  assumptions: [],
  openPoints: [],
} as const;

/** 偽の claude が書く、入力待ちの要点。形は `infrastructure/input-brief-format.ts` に合わせる。 */
export const FAKE_BRIEF = {
  kind: "decide",
  headline: "偽の claude は、検証を通せませんでした。",
  facts: ["検証が求めるファイルが、まだない"],
  questions: [
    {
      text: "もう1回直しますか？",
      options: ["直す", "直さない"],
      recommended: 1,
      reason: "次の直しで、足りないファイルができるため。",
    },
  ],
} as const;

/** 偽の claude が書く、設計の要点。形は `infrastructure/design-overview-format.ts` に合わせる。 */
export const FAKE_OVERVIEW = {
  headline: "足したタスクが、一覧に出るようにする",
  reason: "足したタスクを、一覧で見つけられない",
  irreversible: [],
  change: {
    text: "今は、足したタスクが一覧に出ない。この後は、足すとすぐに出る",
    figure: {
      kind: "flow",
      title: "偽の claude が描いた流れ",
      omits: false,
      trunk: [
        { text: "タスクを足す", by: "you", added: false },
        { text: "一覧に出る", by: "app", added: true },
      ],
      branches: [],
    },
  },
  cautions: [],
  rollback: null,
  questions: [
    {
      text: "在庫が0のときは、行を隠しますか？",
      options: ["隠さない", "隠す"],
      recommended: 1,
      reason: "隠すと、品切れに気づけないため。",
      points: [1],
      when: null,
      redoOptions: [],
    },
  ],
  yourTurn: [],
  notDoing: [],
  alternatives: [],
} as const;

/** 偽の claude が書く、タスクの説明の要点。形は `infrastructure/item-overview-format.ts` に合わせる。 */
export const FAKE_ITEM_OVERVIEW = {
  before: "一覧に、足したタスクが出ない",
  after: "一覧に、足したタスクが出る",
  changes: ["一覧の件数に、足したタスクが入る"],
  figure: {
    kind: "flow",
    title: "偽の claude が描いた流れ",
    omits: false,
    trunk: [
      { text: "タスクを足す", by: "you" },
      { text: "一覧に出る", by: "app" },
    ],
    branches: [],
  },
  cautions: [],
  undecided: [],
  notDoing: [],
} as const;

// PR 前のレビューのまとめ役に、結果を書かせる頼みの文(`coordinationReportPrompt`)の一文。
const COORDINATION_ASKED =
  /確かめ終えたら、結果を、決まった形の JSON で書いてください/;

/** 偽の claude が書く、まとめ役の結果。いつも、読み手の指摘をすべて残す。形は `infrastructure/review-coordination.ts` に合わせる。 */
export const FAKE_COORDINATION = {
  summary: "偽の claude が、読み手の指摘をまとめました。",
  merged: [],
  dropped: [],
} as const;

/** 偽の claude が書く要件。形は `infrastructure/requirements-format.ts` に合わせる。 */
export const FAKE_REQUIREMENTS = {
  summary: "偽の claude が書いた要件です。",
  acceptanceCriteria: ["画面を開くと、足したタスクが一覧に出る"],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
} as const;

/**
 * 偽の claude が書く設計。形は `infrastructure/design-format.ts` に合わせる。
 *
 * 決まっていない点を1つ持つので、要件と設計の門をまとめた流れも、設計の後で止まる。サブタスクには分けない。
 */
export const FAKE_DESIGN = {
  summary: "偽の claude が書いた設計です。",
  approach: "一覧の行に、在庫の数を足す。",
  impact: "なし。一覧の行を使う、ほかの画面を探した。",
  sections: [
    { kind: "screen", text: "行の右端に、在庫の数を出す。" },
    { kind: "test", text: "在庫が0の行と、1以上の行を確かめる。" },
  ],
  notApplicable: [
    "data",
    "interface",
    "flow",
    "security",
    "migration",
    "operation",
  ],
  files: ["src/search/filter-products-by-category-and-stock.ts"],
  openQuestions: ["在庫が0のときは、行を隠すか(隠さないことを勧める)。"],
  split: { children: [], noSplitReason: "1つの PR に収まる変更です。" },
  decision: {
    irreversible: [],
    personSteps: [],
    notDoing: ["入荷の予定は出さない"],
    alternatives: [
      {
        option: "在庫を、商品の画面だけに出す",
        reason: "一覧から、1件ずつ開くことになる",
      },
    ],
  },
} as const;

/** 偽の claude が、大きいと判断するタスクの題。 */
export const LARGE_CHANGE_TITLE = "在庫の数を、店ごとに分けて出す";

/**
 * パターンの判断の答えを作る。形は `infrastructure/agent/pattern-routing.ts` の JSON Schema に合わせる。
 *
 * 題が `LARGE_CHANGE_TITLE` のタスクだけを、大きいと答える。ほかの所見は、いつもないと答える。
 *
 * @param prompt 頼みの文。題を読む。
 */
export function patternRoutingOutput(prompt: string): unknown {
  return {
    openDecisions: false,
    unclearDoneCondition: false,
    largeChange: workItemTitle(prompt) === LARGE_CHANGE_TITLE,
    hardToUndo: false,
    defectReport: false,
    reason: "偽の claude の判断です。",
  };
}

/**
 * 渡されたプロンプトが、要件か設計を考えるか、設計を反証するか、画面のモックアップの材料を読む頼みかを答える。読むだけなので、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isDocumentReadPrompt(prompt: string): boolean {
  return DOCUMENT_READ_STARTS.some((start) => prompt.startsWith(start));
}

// 答えを、`json` の囲み1つの文にする。形は、頼む文(`repliesAnswerFormatLines` など)が決めた形である。
function jsonBlock(value: unknown): string {
  return ["```json", JSON.stringify(value), "```"].join("\n");
}

/**
 * 文で答える呼び出し(`answersInText`)の、結果の文を作る。頼む文を見て、答えの形を選ぶ。
 *
 * - 修正依頼の答え(中身の数を書く文): `json` の囲みに、`entryReplies` と同じ答えを入れる
 * - PR の本文だけ: `json` の囲みに、`prText` と同じ本文を、`prBody` で入れる
 * - 要件と設計: `json` の囲みに、`FAKE_REQUIREMENTS` と `FAKE_DESIGN` を入れる
 * - 設計への反論: `json` の囲みに、反論なし(`FAKE_OBJECTIONS`)を入れる
 * - 画面のモックアップ: `json` の囲みに、`FAKE_MOCKUP` を入れる
 * - PR 前のレビューのまとめ役の結果: `json` の囲みに、`FAKE_COORDINATION` を入れる
 * - コードを動かしてよいかの判断と、レビューの報告: `json` の囲みに、形を渡された呼び出しと同じ答えを入れる
 * - 調査の報告: `json` の囲みに、`investigationReportFor` の報告を入れる
 * - ほかは、PR の文: `prTextAnswer`
 *
 * @param prompt 渡されたプロンプト。
 * @param session 続けるセッションの値のうち、題と、中身ごとの答えの種類と、返信を受けた再レビューか。
 */
export function textAnswer(
  prompt: string,
  session: Pick<
    Session,
    "title" | "replyKinds" | "replyLocalPath" | "replyRereview"
  >,
): string {
  if (REQUIREMENTS_ASKED.test(prompt)) {
    return jsonBlock(FAKE_REQUIREMENTS);
  }
  if (DESIGN_ASKED.test(prompt)) {
    return jsonBlock(FAKE_DESIGN);
  }
  if (OBJECTIONS_ASKED.test(prompt)) {
    return jsonBlock(FAKE_OBJECTIONS);
  }
  if (MOCKUP_ASKED.test(prompt)) {
    return jsonBlock(FAKE_MOCKUP);
  }
  if (COORDINATION_ASKED.test(prompt)) {
    return jsonBlock(FAKE_COORDINATION);
  }
  if (TRIAGE_ASKED.test(prompt)) {
    return jsonBlock(reviewTriageFor(session.title));
  }
  if (REVIEW_REPORT_ASKED.test(prompt)) {
    return jsonBlock(
      reviewOutputFor(session.title, session.replyRereview === true),
    );
  }
  if (ENTRY_COUNT.test(prompt)) {
    return jsonBlock(
      entryReplies(prompt, session.replyKinds, session.replyLocalPath),
    );
  }
  if (prompt.startsWith(PR_BODY_ALONE_START)) {
    return jsonBlock({ prBody: prText(session.title).body });
  }
  if (REPORT_ASKED.test(prompt)) {
    return jsonBlock(investigationReportFor(session.title));
  }
  return prTextAnswer(session.title);
}

/**
 * PR の題と本文を作る。形は `infrastructure/agent/pr-text.ts` の JSON Schema に合わせる。
 *
 * @param title タスクの題。分からなければ null。
 * @returns 題がなければ、決まった題にする。
 */
export function prText(title: string | null): { title: string; body: string } {
  const name = title ?? FALLBACK_TITLE;
  return {
    title: name,
    body: [
      "## 何が変わるか",
      `${name}。`,
      "## あなたがすること",
      "マージの前に決めることは、ありません。",
      "**マージの後にすること:** なし",
      "## 知っておくこと",
      "- **戻し方:** この PR を revert すれば戻ります",
      "## 詳細",
      "<details>\n<summary>確認したこと</summary>",
      [
        "- 偽の claude が書いた本文です",
        ...(name === CLAIM_CONTRADICTED.title
          ? [`- ${CLAIM_CONTRADICTED.statement}`]
          : []),
      ].join("\n"),
      "</details>",
    ].join("\n\n"),
  };
}

// `--json-schema` の形のうち、答え分けに使う項目だけ。
const schemaShape = z.object({ properties: z.record(z.string(), z.unknown()) });

// 渡された形が、名前の項目を持つか。
function hasProperty(jsonSchema: string, name: string): boolean {
  const parsed = schemaShape.safeParse(JSON.parse(jsonSchema));
  return parsed.success && Object.hasOwn(parsed.data.properties, name);
}

/**
 * 渡された形が、PR の本文だけを頼むものかを答える。`prBody` を持ち、`replies` を持たなければそうとみなす。
 *
 * 答えと並べて `prBody` を頼む形は、`replies` を持つので、含めない(`isEntryRepliesSchema`)。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isPrBodySchema(jsonSchema: string): boolean {
  return (
    hasProperty(jsonSchema, "prBody") && !hasProperty(jsonSchema, "replies")
  );
}

/**
 * 渡された形が、PR の文のものかを答える。`title` と `body` を持ち、`reviewPoints` を持たなければそうとみなす。
 *
 * `reviewPoints` を持つのは、初期設定のタスクの PR の文である。偽の claude は、それには答えない。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isPrTextSchema(jsonSchema: string): boolean {
  return (
    hasProperty(jsonSchema, "title") &&
    hasProperty(jsonSchema, "body") &&
    !hasProperty(jsonSchema, "reviewPoints")
  );
}

/**
 * 渡された形が、登録の前の確かめの答えのものかを答える。`missing` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isReadinessSchema(jsonSchema: string): boolean {
  return hasProperty(jsonSchema, "missing");
}

// サーバーの確かめの頼みの文(`work-item-readiness-prompts.ts` の `readinessPrompt`)で、説明を囲む区切り。
const DESCRIPTION_BLOCK =
  /<work-item-description-([^>\n]+)>\n([\s\S]*?)\n<\/work-item-description-\1>/;

/**
 * 頼みの文から、タスクの説明を取り出す。
 *
 * @param prompt 渡されたプロンプト。
 * @returns 説明の区切りの中身。区切りがなければ null。空の説明は空文字。
 */
export function workItemDescription(prompt: string): string | null {
  return DESCRIPTION_BLOCK.exec(prompt)?.[2] ?? null;
}

/** 説明がないときに挙げる、足りない点。 */
export const READINESS_MISSING_TEXTS = [
  "何ができれば終わりかを、説明に書いてください。",
  "直す対象の画面か API を、説明に書いてください。",
] as const;

/**
 * 登録の前の確かめの答えを作る。形は `infrastructure/agent/readiness.ts` の JSON Schema に合わせる。
 *
 * 説明が空か空白だけなら、足りない点を挙げる。ほかは、足りないものなしにする。
 *
 * @param prompt 頼みの文。説明を読む。
 */
export function readinessOutput(prompt: string): unknown {
  const description = workItemDescription(prompt);
  return {
    missing:
      description?.trim() === ""
        ? READINESS_MISSING_TEXTS.map((text) => ({ text }))
        : [],
  };
}

/**
 * 渡された形が、PR の本文の主張の判定のものかを答える。`claims` を持てばそうとみなす。
 *
 * @param jsonSchema `--json-schema` の値。
 */
export function isClaimJudgeSchema(jsonSchema: string): boolean {
  return hasProperty(jsonSchema, "claims");
}

// CI の失敗の原因の答え。番号は、サーバーの頼みの文(`ci-job-log-prompt.ts` の `ciLogLines`)が、ログの区切りの外に書く。
function ciDiagnosisOutput(prompt: string): unknown {
  return {
    jobs: [...prompt.matchAll(/次のログは、番号(\d+)のジョブ/gu)].map(
      ([, number]) => ({ number: Number(number), cause: "undecided" }),
    ),
  };
}

/**
 * PR の本文の主張の判定の答えを作る。形は `infrastructure/agent/claim-judge.ts` の JSON Schema に合わせる。
 *
 * 頼みの文に、見本の主張の文(`CLAIM_CONTRADICTED.statement`)があれば、その文を引いて、記録と合わないと答える。ほかは、主張を1つも挙げない。
 *
 * @param prompt 頼みの文。本文を読む。
 */
export function claimJudgeOutput(prompt: string): unknown {
  return {
    claims: prompt.includes(CLAIM_CONTRADICTED.statement)
      ? [
          {
            quote: CLAIM_CONTRADICTED.statement,
            verdict: "contradicted",
            reason: CLAIM_CONTRADICTED.reason,
          },
        ]
      : [],
  };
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
    "このタスクの範囲を超える大きな変更なので、見送りました。別のタスクに分けると、安全に進められます。",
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
    decline: `移行の方針は、手元のメモにまとめてあります。/srv/${user}/notes/migration.md を見てください。このタスクでは見送ります。`,
  };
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
const REVIEW_PROMPT = /^次のタスクは、PR #(\d+) のレビューです。/;

// サーバーの、コードを動かして確かめる頼みの文(`reviewExecutePrompt`)の、最初の文。
const REVIEW_EXECUTE_START =
  "コードを動かして、読んで見つけた点を確かめてください。";

/**
 * レビューの頼みの文から、見本のタスクの題を取り出す。
 *
 * レビューの頼みの文は、PR の番号を持ち、タスクの題を持たない。番号で、見本のタスクを引く。
 *
 * @param prompt 渡されたプロンプト。
 * @returns レビューの頼みでなければ、見本にない番号なら null。
 */
export function reviewTitleOf(prompt: string): string | null {
  const number = REVIEW_PROMPT.exec(prompt)?.[1];
  return number === undefined ? null : reviewItemTitleOf(Number(number));
}

/**
 * 渡されたプロンプトが、レビューで読むか、コードを動かして確かめるか、PR を作る前に変更を読むか、その指摘をまとめる頼みかを答える。どれも、コードを変えない。
 *
 * @param prompt 渡されたプロンプト。
 */
export function isReviewPrompt(prompt: string): boolean {
  return (
    REVIEW_PROMPT.test(prompt) ||
    prompt.startsWith(REVIEW_EXECUTE_START) ||
    prompt.startsWith(PRE_REVIEW_OPENING) ||
    prompt.startsWith(COORDINATION_OPENING)
  );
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

// 動き方。`sleep` は止められるまで待ち、`commit` はコミットして終わる。
const modeSchema = z.object({
  mode: z.enum(["commit", "sleep"]),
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
 *
 * @param cwd 作業のフォルダ。
 */
export function reviewReadEvents(cwd: string): readonly unknown[] {
  const calls = [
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

// 設定のファイルのうち、コミットに付ける署名だけを読む。
const attributionShape = z.object({
  attribution: z.object({ commit: z.string() }),
});

// 設定のファイルの `attribution.commit` を読む。設定を渡されなければ、署名はない。
async function commitSignatureIn(settings: string | null): Promise<string> {
  if (settings === null) return "";
  return attributionShape.parse(await readJson(settings)).attribution.commit;
}

// 1行のファイルを足して、設定の署名を付けてコミットする。
async function commit(
  title: string | null,
  settings: string | null,
): Promise<void> {
  const signature = await commitSignatureIn(settings);
  const folder = "fake-changes";
  const count = existsSync(folder) ? readdirSync(folder).length : 0;
  const file = join(folder, `${count + 1}.md`);
  await Bun.write(file, `- ${title ?? FALLBACK_TITLE}\n`);
  git(["add", "--", file]);
  git([
    "commit",
    "--quiet",
    "-m",
    title ?? FALLBACK_TITLE,
    ...(signature === "" ? [] : ["-m", signature]),
  ]);
}

// いつも同じ答えを返す形。形だけが持つ欄の名前と、答えの組である。
const FIXED_ANSWERS = [
  ["acceptanceCriteria", FAKE_REQUIREMENTS],
  ["approach", FAKE_DESIGN],
  ["objections", FAKE_OBJECTIONS],
  ["html", FAKE_MOCKUP],
  ["dropped", FAKE_COORDINATION],
  ["irreversible", FAKE_OVERVIEW],
  ["undecided", FAKE_ITEM_OVERVIEW],
  ["headline", FAKE_BRIEF],
] as const;

// `--json-schema` を渡された呼び出しの、構造化した答え。形を渡されていなければ null。
// `viaTool` は、答えを出す道具(`StructuredOutput`)を呼んだ印を、作業ログに残すか。PR の文を頼む呼び出しだけ、残す。
// ほかの呼び出し(レビュー、修正依頼の答え)の作業ログは、起動と終了の行だけである。
function structuredAnswer(
  call: PrintCall,
  session: Session,
): { readonly value: unknown; readonly viaTool: boolean } {
  const schema = call.jsonSchema;
  if (schema === null) return { value: null, viaTool: false };
  if (isReviewTriageSchema(schema)) {
    return { value: reviewTriageFor(session.title), viaTool: false };
  }
  if (isReviewReportSchema(schema)) {
    return {
      value: reviewOutputFor(session.title, session.replyRereview === true),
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
  if (isPrBodySchema(schema)) {
    return { value: { prBody: prText(session.title).body }, viaTool: false };
  }
  // 見本の設計は、要点を持つかを、見本の側で決めてある。確認を待つ設計の見張りが頼んでも、答えない。
  if (
    hasProperty(schema, "irreversible") &&
    !call.prompt.includes(FAKE_DESIGN.summary)
  ) {
    return { value: null, viaTool: false };
  }
  const fixed = FIXED_ANSWERS.find(([key]) => hasProperty(schema, key));
  if (fixed !== undefined) return { value: fixed[1], viaTool: false };
  if (hasProperty(schema, "largeChange")) {
    return { value: patternRoutingOutput(call.prompt), viaTool: false };
  }
  if (hasProperty(schema, "jobs")) {
    return { value: ciDiagnosisOutput(call.prompt), viaTool: false };
  }
  if (isReadinessSchema(schema)) {
    return { value: readinessOutput(call.prompt), viaTool: false };
  }
  if (isClaimJudgeSchema(schema)) {
    return { value: claimJudgeOutput(call.prompt), viaTool: false };
  }
  if (hasProperty(schema, "conclusion")) {
    return { value: investigationReportFor(session.title), viaTool: false };
  }
  if (isPrTextSchema(schema)) {
    return { value: prText(session.title), viaTool: true };
  }
  // 答えを知らない形に、PR の文を返さない。まねない呼び出しは、気づけるように 2 で終わる。
  throw new Error("fake claude: unsupported --json-schema");
}

/**
 * アシスタントの筋書きの1歩を、本物の claude と同じ形の行にする。
 *
 * @param step 書きかけの文字か、道具の呼び出し。
 * @returns 文字は `--include-partial-messages` の差分の行、道具は `assistant` の行。
 */
export function assistantStepEvent(step: AssistantStep) {
  return "text" in step
    ? {
        type: "stream_event",
        event: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: step.text },
        },
      }
    : {
        type: "assistant",
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "toolu_fake_assistant",
              name: assistantToolName(step.tool),
              input: step.input,
            },
          ],
        },
      };
}

// アシスタントの質問に、筋書きのとおりに答える。止められるまで待つ筋書きでは、答え終わらない。
async function answerQuestion(call: PrintCall): Promise<void> {
  const sessionId = crypto.randomUUID();
  const model = modelNameOf(call.model, undefined);
  emit(
    initEvent(
      sessionId,
      call,
      await discover(call),
      FAKE_CLAUDE_VERSION,
      model,
    ),
  );
  emit(rateLimitEvent(Date.now()));
  const { steps, waits } = assistantSteps(call.prompt);
  for (const step of steps) {
    emit(assistantStepEvent(step));
    await Bun.sleep(ASSISTANT_STEP_MS);
  }
  if (waits) {
    setInterval(() => {}, 2 ** 31 - 1);
    return;
  }
  emit(
    resultEvent({
      sessionId,
      totalCostUsd: COSTS.answer,
      text: assistantAnswerText(steps),
      structuredOutput: null,
      modelUsage: modelUsageOf({ [model]: COSTS.answer }, model),
    }),
  );
}

async function main(): Promise<void> {
  const [stateDir = "", ...args] = Bun.argv.slice(2);
  const call = parseClaudeArgs(args);
  if (call.kind === "auth_status") {
    const expiresAt = new Date(Date.now() + LOGIN_DAYS * 24 * 60 * 60 * 1000);
    emit({ loggedIn: true, loginExpiresAt: expiresAt.toISOString() });
  } else if (call.answersQuestion) {
    await answerQuestion(call);
  } else {
    await runWork(stateDir, call);
  }
}

// 実行と、登録の前の確かめなどの呼び出しをまねる。
async function runWork(stateDir: string, call: PrintCall): Promise<void> {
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
        costUsd:
          Math.round((session.costUsd - (previous?.costUsd ?? 0)) * 100) / 100,
        at: new Date(),
      }),
    );

  // 止められるまで待つ起動は、`system/init` を書く前に、記録を送る。テストは、`system/init` が届いてから止める。
  // 記録を後に送ると、`system/init` が届いた直後に止めたとき、記録が届くかが回ごとに変わる。
  // 本物の claude は、動いている間に記録を送るので、動いている起動が、記録をすでに持つ状態にもなる。作業ログは、動いている起動の内訳を出さない。
  // 作業の呼び出しは、形を渡されず、文で答える呼び出しでもないものである。
  const works = call.jsonSchema === null && !answersInText(call);
  const mode = works
    ? modeSchema.parse(await readJson("fake-agent.json")).mode
    : undefined;
  const sleeps = mode === "sleep";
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
  // レビューの読みの呼び出しは、読む道具を呼んだ印を出す。
  if (reviewTitleOf(call.prompt) !== null) {
    for (const event of reviewReadEvents(process.cwd())) emit(event);
  }
  if (works && !isDocumentReadPrompt(call.prompt)) {
    // レビューは、作業ログに書く道具を呼ばない。ほかの作業の呼び出しは、作業ログの画面のために書く。
    // 止められるまで待つ呼び出しは、最後の道具の結果を返さないまま待つ。
    if (!isReviewPrompt(call.prompt)) {
      for (const line of workLines({
        title: session.title,
        folder: process.cwd(),
        flavor: workFlavorOf(call),
        pending: sleeps,
        question: null,
        now: new Date(),
      })) {
        emit(line);
      }
    }
    if (sleeps) {
      // 止められるまで待つ。サーバーがプロセスグループごと止めたかを、テストが pid で確かめる。
      await Bun.write(join(stateDir, "sleeping", String(process.pid)), "");
      setInterval(() => {}, 2 ** 31 - 1);
      return;
    }
    // レビューは、コードを変えない。動き方によらず、コミットしない。
    if (!isReviewPrompt(call.prompt) && !commitsNothing(session.replyKinds)) {
      await commit(session.title, call.settings);
    }
  }
  const answer = structuredAnswer(call, session);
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
      text: answersInText(call) ? textAnswer(call.prompt, session) : "Done.",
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
