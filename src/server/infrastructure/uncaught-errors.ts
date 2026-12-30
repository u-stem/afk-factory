import { APP_NAME } from "@/server/domain/app-name";
import { logError } from "@/server/infrastructure/error-log";

// 受ける関数を、もう置いたかの印。評価し直すたびに足すと、同じ例外を何度も書くため。
const UNCAUGHT_SLOT = Symbol.for(`${APP_NAME}.uncaught`);

// 例外を数える関数を置く場所。受ける関数は、DB を開く前に1回だけ置くので、呼ばれた時点のものをここから読む。
const COUNT_SLOT = Symbol.for(`${APP_NAME}.uncaught-count`);

type UncaughtTarget = {
  readonly on: (
    event: "uncaughtException" | "unhandledRejection",
    listener: (error: unknown) => void,
  ) => unknown;
  readonly execArgv: readonly string[];
  readonly exit: (code: number) => unknown;
};

/**
 * 受け止めていない例外と reject を、`logError` で書き、`countUncaughtErrorsWith` で渡した関数で数える。何度呼んでも、受ける関数を置くのは1回だけである。
 *
 * 受けないと Bun が直接書き、日時が付かず、保存先の例外の文(行の値を含みうる)も出る。
 * 終わり方は、受けないときの Bun に合わせる。終了コード 1 で終わり、`bun --hot` では、直した後の評価し直しを待って、プロセスを残す(Bun 1.5.0 で確認)。
 * ただし `bun --hot` では、受けないときと違い、例外の後もタイマー(見張りなど)が動き続ける。
 *
 * @param target 受ける `process`。
 * @param slots 置いた印と、数える関数を置くオブジェクト。評価し直しても残る `globalThis` を渡す。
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
      try {
        const count: unknown = Reflect.get(slots, COUNT_SLOT);
        if (typeof count === "function") {
          Reflect.apply(count, undefined, [error]);
        }
      } finally {
        // 書けなくても、数えられなくても、壊れたまま動き続けない。
        if (!target.execArgv.includes("--hot")) target.exit(1);
      }
    }
  };
  // reject は `uncaughtException` だけでは届かないことがあるので、両方で受ける。
  target.on("uncaughtException", reporter("Uncaught exception:"));
  target.on("unhandledRejection", reporter("Unhandled rejection:"));
}

/**
 * 受け止めていない例外と reject を、数える関数を渡す。渡す前(DB を開く前)の例外は、書くだけで数えない。
 *
 * 評価し直すたびに呼び、新しい保存先で数える関数に替える。
 *
 * @param slots `reportUncaughtErrors` に渡したオブジェクト。
 * @param count 投げられた値を、その場で数える関数。すぐ後にプロセスが終わるので、後に回さない。
 */
export function countUncaughtErrorsWith(
  slots: object,
  count: (error: unknown) => void,
): void {
  Reflect.set(slots, COUNT_SLOT, count);
}
