import type { useRouter } from "@tanstack/react-router";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import type { ActionResult } from "@/client/lib/api-result";
import { isOnScreen } from "@/client/lib/arrival-focus";
import type { QuotedMessage } from "@/client/lib/quoted-message";
import { createKeyedSingleFlight } from "@/client/lib/single-flight";
import { focusLeftByUndo, focusRestoredElement } from "@/client/lib/undo-focus";

type Router = ReturnType<typeof useRouter>;

/**
 * 外す API の結果。
 *
 * `declined` は、外さなかったことを、`remove` がもう利用者に伝えたこと(断りのトーストを出した、確かめのダイアログを開いた)。
 * 受け取ったら、何もしない。
 */
export type RemovalOutcome =
  ActionResult | { readonly ok: false; readonly reason: "declined" };

/**
 * 外す操作と、「元に戻す」で戻す操作の中身。一覧の種類ごとに1つ作る。
 */
export type UndoableRemovalSpec<
  Item,
  RestoreFailure extends { readonly ok: false; readonly reason: string },
> = {
  /** 外す API を呼ぶ。404 は、別のタブで外したなどとして、トーストを出さずに読み直す。 */
  readonly remove: (item: Item) => Promise<RemovalOutcome>;
  /** 戻す API を呼ぶ。 */
  readonly restore: (
    item: Item,
  ) => Promise<{ readonly ok: true } | RestoreFailure>;
  /** 外している途中の行を見分ける鍵。同じ鍵の外す操作は、重ねて動かさない。 */
  readonly removingKey: (item: Item) => string;
  /** 戻している途中の行を見分ける鍵。同じ鍵の戻す操作は、重ねて動かさない。 */
  readonly restoringKey: (item: Item) => string;
  /** 一覧のある画面のパス。ほかの画面にいるときは、戻した後にフォーカスを動かさない。 */
  readonly listPath: (item: Item) => string;
  /** 戻した行の、フォーカスを移す要素を探すセレクタ。 */
  readonly restoredSelector: (item: Item) => string;
  /** 外したときのトーストの文。 */
  readonly removedMessage: (item: Item) => string | QuotedMessage;
  /** 外したときのトーストの、2行目に出す補足。「元に戻す」でも戻らないものを伝える。省くか `undefined` なら、出さない。 */
  readonly removedNote?: (item: Item) => string | undefined;
  /** 外すのに失敗したとき(404 を除く)のトーストの文。 */
  readonly removeFailedMessage: string;
  /** 戻すのに失敗したときのトーストの文。 */
  readonly restoreFailedMessage: (failure: RestoreFailure) => string;
  /** 戻すのに失敗したときに、トーストからやり直せるか。何度試しても戻らない失敗では false にする。 */
  readonly canRetryRestore: (reason: RestoreFailure["reason"]) => boolean;
  /**
   * 戻すのに失敗したときに、一覧を読み直すか。
   *
   * 断られたとき(別のタブで登録し直した、上限に達したなど)に true にする。今の一覧を出すため。
   */
  readonly reloadsOnRestoreFailure: (
    reason: RestoreFailure["reason"],
  ) => boolean;
};

/**
 * 一覧の行を、確認を出さずに外し、「元に戻す」を持つトーストを出す関数を作る。モジュールで1度だけ呼ぶ。
 *
 * 戻したら、一覧を読み直してから、戻した行へフォーカスを移す。
 * 外す途中と戻す途中の行は、重ねて動かさない。
 * 「元に戻す」は、トーストが消えた後も、別のトースト(戻すのに失敗したときのやり直し)から押されうる。
 * そこで、途中かどうかは、作った関数ごとに、描画をまたいで持つ。
 *
 * @param spec 外す操作と戻す操作の中身。
 * @returns ルーターと行を受け取り、外す関数。外し終えるか、失敗を知らせ終えたら解決する。
 */
export function createUndoableRemoval<
  Item,
  RestoreFailure extends { readonly ok: false; readonly reason: string },
>(
  spec: UndoableRemovalSpec<Item, RestoreFailure>,
): (router: Router, item: Item) => Promise<void> {
  const removeOnce = createKeyedSingleFlight<string>();
  const restoreOnce = createKeyedSingleFlight<string>();

  const restoreAgain = (
    router: Router,
    item: Item,
    leftAt: Element | null,
  ): Promise<void> =>
    restoreOnce(spec.restoringKey(item), async () => {
      const result = await spec.restore(item);
      if (!result.ok) {
        if (spec.reloadsOnRestoreFailure(result.reason)) {
          await router.invalidate().catch(() => undefined);
        }
        // やり直せる失敗は、トーストが消えていても、やり直せるようにする。
        notifyError(
          spec.restoreFailedMessage(result),
          spec.canRetryRestore(result.reason)
            ? () => {
                void restoreAgain(router, item, focusLeftByUndo());
              }
            : undefined,
        );
        return;
      }
      // 読み直しに失敗しても、戻すことはできている。
      await router.invalidate().catch(() => undefined);
      if (!isOnScreen(router.state.location.pathname, spec.listPath(item))) {
        return;
      }
      // フォーカスが「元に戻す」を押した後の場所から動いていなければ、戻した行へ移す。
      focusRestoredElement(spec.restoredSelector(item), leftAt);
    });

  return (router, item) =>
    removeOnce(spec.removingKey(item), async () => {
      const result = await spec.remove(item);
      if (!result.ok && result.reason === "declined") return;
      if (!result.ok && result.reason !== "not_found") {
        notifyError(spec.removeFailedMessage);
        return;
      }
      // 見つからないとき(別のタブで外したなど)は、トーストを出さずに読み直す。
      await router.invalidate().catch(() => undefined);
      if (!result.ok) return;
      notifyUndoable(
        spec.removedMessage(item),
        () => {
          void restoreAgain(router, item, focusLeftByUndo());
        },
        spec.removedNote?.(item),
      );
    });
}
