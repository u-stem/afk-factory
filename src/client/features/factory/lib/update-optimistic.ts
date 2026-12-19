import type { Factory } from "@/client/features/factory/api/factory-api";

type Update = Factory["update"];

/**
 * 「更新する」を押した直後に、サーバーの答えを待たずに出す状態。
 *
 * 更新を始められる状態(新しい版があり妨げがない、または失敗の後で、もう一度始められる)のときだけ返す。
 * 動いている作業がなければ、待たずに更新が始まるので、待ちを挟まず、更新中にする。
 * 待ちを一瞬だけ出して、すぐ更新中に替えると、画面がちらつくため。作業が動いていれば、待ちである。
 *
 * @param update 今の状態。
 * @param running 実行が進行中か。
 * @returns 押した後の状態。押せない状態なら null。
 */
export function reservedView(update: Update, running: boolean): Update | null {
  const tag =
    update.kind === "available" && update.blocker === null
      ? update.tag
      : update.kind === "failed"
        ? update.retry?.tag
        : undefined;
  if (tag === undefined) return null;
  return running ? { kind: "waiting", tag } : { kind: "updating", tag };
}

/**
 * 「取り消す」を押した直後に、サーバーの答えを待たずに出す状態。
 *
 * @param update 今の状態。
 * @returns 取り消した後の状態。予約していなければ null。
 */
export function cancelledView(update: Update): Update | null {
  return update.kind === "waiting"
    ? { kind: "available", tag: update.tag, blocker: null }
    : null;
}
