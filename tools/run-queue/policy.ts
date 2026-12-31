// 重い実行の順番待ち(`queue.ts`)の、入出力を持たない部分。
// 待つかどうかの判断、持ち主の記録の読み書き、画面に出す文、並び順の名前を決める。
// 仕組みと理由は docs/development/testing.md の「重い実行の順番待ち」にある。

import { z } from "zod";

/** 順番待ちを飛ばす環境変数。`1` などの真の値で飛ばす。 */
export const SKIP_ENV = "AFKTORY_SKIP_RUN_QUEUE";

/** 鍵を持つ親が、子へ渡す環境変数。値は鍵のファイルのパス。 */
export const HELD_ENV = "AFKTORY_RUN_QUEUE_HELD";

/** 鍵の置き場を替える環境変数。テストが、本物の置き場に触れないために使う。 */
export const DIR_ENV = "AFKTORY_RUN_QUEUE_DIR";

const FALSY_VALUES = new Set(["", "0", "false"]);

/** 環境変数が、真の値(空、`0`、`false` のほか)で設定されているかを返す。 */
export function isTruthy(value: string | undefined): boolean {
  return value !== undefined && !FALSY_VALUES.has(value.toLowerCase());
}

/**
 * 順番待ちをするかを決める。
 *
 * @param env - 環境変数。
 * @param lockPath - 今回使う鍵のファイルのパス。親が同じ鍵を持つかの比較に使う。
 * @returns 待つなら `queue`。飛ばすなら理由(`skip`: 利用者の指定、`ci`: CI、`held`: 親が持つ)。
 */
export function decideQueueUse(
  env: Readonly<Record<string, string | undefined>>,
  lockPath: string,
): "queue" | "skip" | "ci" | "held" {
  if (isTruthy(env[SKIP_ENV])) return "skip";
  if (isTruthy(env.CI)) return "ci";
  // 別の鍵を指す値は、テストの隔離した置き場などに漏れた値なので、飛ばす理由にしない。
  if (env[HELD_ENV] === lockPath) return "held";
  return "queue";
}

// 画面に出す1行の文。囲いの中のコードも書けるので、端末を操る文字と、改行と、長すぎる文は受けない。
const lineSchema = z
  .string()
  .max(1024)
  .regex(/^\P{C}*$/u);

const ownerSchema = z.object({
  pid: z.number().int().positive(),
  label: lineSchema,
  cwd: lineSchema,
  since: lineSchema,
});

/** 鍵を持つ実行の記録。待つ側の画面に出す。 */
export type Owner = z.infer<typeof ownerSchema>;

export function serializeOwner(owner: Owner): string {
  return JSON.stringify(owner);
}

/** 鍵のファイルの中身を読む。書き込みの途中や、空のとき、画面に出せない文字があるときは `undefined` を返す。 */
export function parseOwner(text: string): Owner | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = ownerSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}

/** ミリ秒を、`45s`、`2m 05s`、`1h 05m` の形にする。 */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

function aheadText(ahead: number): string {
  return ahead > 0 ? `${ahead} waiting ahead of you` : "";
}

/**
 * 待ち始めに1回だけ出す文。持ち主と、飛ばし方を伝える。
 *
 * @param input.heldForMs - 持ち主が鍵を取ってからの時間。持ち主が分からなければ `undefined`。
 */
export function formatWaitingLine(input: {
  owner: Owner | undefined;
  ahead: number;
  heldForMs: number | undefined;
}): string {
  const { owner, ahead, heldForMs } = input;
  const holder =
    owner === undefined
      ? "holder not known yet"
      : `pid ${owner.pid}, "${owner.label}", ${owner.cwd}, since ${owner.since}${
          heldForMs === undefined ? "" : ` (${formatDuration(heldForMs)} ago)`
        }`;
  const queue = ahead > 0 ? ` ${aheadText(ahead)}.` : "";
  return `[run-queue] Waiting for another heavy run: ${holder}.${queue} Set ${SKIP_ENV}=1 to skip the queue.`;
}

/** 待っている間に、低い頻度で出す短い文。 */
export function formatReminderLine(input: {
  waitedMs: number;
  owner: Owner | undefined;
  ahead: number;
}): string {
  const { waitedMs, owner, ahead } = input;
  const parts = [
    owner === undefined ? "holder not known yet" : `pid ${owner.pid}`,
    aheadText(ahead),
  ].filter((part) => part !== "");
  return `[run-queue] Still waiting (${formatDuration(waitedMs)}): ${parts.join(", ")}.`;
}

/** 待ってから始めるときに、1回だけ出す文。 */
export function formatAcquiredLine(waitedMs: number): string {
  return `[run-queue] Starting after waiting ${formatDuration(waitedMs)}.`;
}

/**
 * 順番待ちの札のファイル名。名前の文字の並びが、着いた順になる。
 *
 * 時刻と pid は、桁をそろえて 0 で埋める。同じミリ秒でも pid の数の順になる。
 *
 * @param nonce - 同じ pid が同じミリ秒に2回作っても、名前が重ならないための文字列。
 */
export function ticketName(nowMs: number, pid: number, nonce: string): string {
  return `${String(nowMs).padStart(15, "0")}-${String(pid).padStart(10, "0")}-${nonce}.ticket`;
}
