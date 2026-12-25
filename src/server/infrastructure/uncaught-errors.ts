import { logError } from "@/server/infrastructure/error-log";

// 受ける関数を、もう置いたかの印。評価し直すたびに足すと、同じ例外を何度も書くため。
const UNCAUGHT_SLOT = Symbol.for("afk-factory.uncaught");

type UncaughtTarget = {
  readonly on: (
    event: "uncaughtException" | "unhandledRejection",
    listener: (error: unknown) => void,
  ) => unknown;
  readonly execArgv: readonly string[];
  readonly exit: (code: number) => unknown;
};

/**
 * 受け止めていない例外と reject を、`logError` で書く。何度呼んでも、受ける関数を置くのは1回だけである。
 *
 * 受けないと Bun が直接書き、日時が付かず、保存先の例外の文(行の値を含みうる)も出る。
 * 終わり方は、受けないときの Bun に合わせる。終了コード 1 で終わり、`bun --hot` では、直した後の評価し直しを待って、プロセスを残す(Bun 1.5.0 で確認)。
 * ただし `bun --hot` では、受けないときと違い、例外の後もタイマー(見張りなど)が動き続ける。
 *
 * @param target 受ける `process`。
 * @param slots 置いた印を置くオブジェクト。評価し直しても残る `globalThis` を渡す。
 */
export function reportUncaughtErrors(
  target: UncaughtTarget,
  slots: object,
): void {
  if (Reflect.get(slots, UNCAUGHT_SLOT) === true) return;
  Reflect.set(slots, UNCAUGHT_SLOT, true);
  const reporter = (message: string) => (error: unknown) => {
    try {
      logError(message, error);
    } finally {
      // 書けなくても、壊れたまま動き続けない。
      if (!target.execArgv.includes("--hot")) target.exit(1);
    }
  };
  // reject は `uncaughtException` だけでは届かないことがあるので、両方で受ける。
  target.on("uncaughtException", reporter("Uncaught exception:"));
  target.on("unhandledRejection", reporter("Unhandled rejection:"));
}
