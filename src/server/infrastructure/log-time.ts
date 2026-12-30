// サーバーのログのすべての行に、書いた日時を付ける。
// ログは、サーバーの標準出力と標準エラーである。書く側(ユースケース、保存先、入口)は、日時を気にせず `console` に書く。

import type { Clock } from "@/server/application/ports/clock";
import { APP_NAME } from "@/server/domain/app-name";
import { JST_OFFSET_MS } from "@/server/domain/metrics-series";

// 包む口。サーバーのコードが使うのは、この4つだけである。
const METHODS = ["log", "info", "warn", "error"] as const;

type LogConsole = Pick<Console, (typeof METHODS)[number]>;

// もう包んだかの印。`bun --hot` は main.ts を評価し直すが、globalThis と console は残る。
// 重ねて包むと、1行に日時がいくつも付く。
const LOG_TIME_SLOT = Symbol.for(`${APP_NAME}.log-time`);

// `console` が、入れ子の中身を省かずに書く深さ。Bun の既定(`--console-depth`)に合わせる。
const INSPECT_DEPTH = 2;

/**
 * 文を行に分け、どの行の頭にも、同じ日時を付ける。
 *
 * 2行目からは、日時の後ろを2字下げる。ログの途中から読んでも、記録の始まりと続きを見分けられるようにするため。
 * 復帰(CR)だけの改行でも分ける。端末で、付けた日時が上書きされないようにするため。
 *
 * @param text 1つの記録の文。終わりの改行は除く。
 * @param at 書いた時刻。
 * @returns 日本時間の日時(`YYYY-MM-DD HH:mm:ss.SSS`)を付けた文。終わりに改行は付けない。
 */
export function stampLines(text: string, at: Date): string {
  const time = new Date(at.getTime() + JST_OFFSET_MS)
    .toISOString()
    .slice(0, -1)
    .replace("T", " ");
  return text
    .replace(/[\r\n]+$/, "")
    .split(/\r\n|\r|\n/)
    .map((line, index) => `${time} ${index === 0 ? "" : "  "}${line}`.trimEnd())
    .join("\n");
}

// `console` に渡した値を、Bun の `console` と同じ見た目の文にする。
// `%s` などの書式は、置き換えずにそのまま書く。サーバーは書式を使わず、文にはパスなどの `%` が入りうるため。
function textOf(values: readonly unknown[]): string {
  return values
    .map((value) =>
      typeof value === "string"
        ? value
        : Bun.inspect(value, { depth: INSPECT_DEPTH }),
    )
    .join(" ");
}

/**
 * `console` の `log`、`info`、`warn`、`error` を包み、書くすべての行に日時を付ける。何度呼んでも、包むのは1回だけである。
 *
 * @param target 包む `console`。
 * @param slots 包んだ印を置くオブジェクト。評価し直しても残る `globalThis` を渡す。
 * @param clock 書いた時刻を読む時計。
 */
export function stampConsole(
  target: LogConsole,
  slots: object,
  clock: Clock,
): void {
  if (Reflect.get(slots, LOG_TIME_SLOT) === true) return;
  Reflect.set(slots, LOG_TIME_SLOT, true);
  for (const method of METHODS) {
    const write = target[method].bind(target);
    target[method] = (...values: unknown[]) => {
      write(stampLines(textOf(values), clock.now()));
    };
  }
}
