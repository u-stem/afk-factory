import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import {
  deleteWorkItem,
  restoreWorkItem,
} from "@/client/features/work-items/api/work-items-api";
import {
  returnStoredDraft,
  takeStoredDraft,
} from "@/client/features/work-items/hooks/form-draft-storage";
import {
  DELETE_FAILED_MESSAGE,
  deletedMessage,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";
import { editDraftKey } from "@/client/features/work-items/lib/edit-form";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  createKeyedSingleFlight,
  createSingleFlight,
} from "@/client/lib/single-flight";
import { focusRestoredElement } from "@/client/lib/undo-focus";

type Router = ReturnType<typeof useRouter>;

// 戻している途中の項目は、重ねて戻さない。「元に戻す」は、トーストが消えた後も、別のトーストから押されうるので、モジュールで持つ。
const restoreOnce = createKeyedSingleFlight<string>();

// 戻した行のリンクへ、フォーカスを移す。
// 空の一覧へ戻すときは、一覧が「項目がない」の表示と入れ替わる(AnimatePresence の mode="wait")。
// 行は、その表示が消える動き(約 150 ms)の後に描かれるので、現れるまで待つ(focusRestoredElement)。
// 行の目印は、work-items-page.tsx の `data-work-item-link`。
function focusRestoredRow(id: string) {
  focusRestoredElement(`[data-work-item-link="${CSS.escape(id)}"]`);
}

// 戻し終えたときに開いている画面。
function restoreScreen(router: Router): RestoreScreen {
  if (router.matchRoute({ to: "/" }) !== false) return { kind: "all" };
  const product = router.matchRoute({ to: "/products/$id" });
  return product === false
    ? { kind: "other" }
    : { kind: "product", productId: product.id };
}

function restoreItem(
  router: Router,
  id: string,
  productId: string | null,
  draft: string | null,
): Promise<void> {
  return restoreOnce(id, async () => {
    const result = await restoreWorkItem(id);
    if (!result.ok) {
      // 見つからないときは、やり直しても戻らない。それ以外は、トーストが消えていても、やり直せるようにする。
      notifyError(
        restoreFailureMessage(result.reason),
        result.reason === "not_found"
          ? undefined
          : () => {
              void restoreItem(router, id, productId, draft);
            },
      );
      return;
    }
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    returnStoredDraft(editDraftKey(id), draft);
    // 戻した行が並ぶ一覧なら、その行へ移す。
    // ほかのプロダクトのページでは、戻した行が見えないので、行き場を失ったフォーカスを見出しへ移す。
    // 一覧のない画面では、フォーカスを動かさない。
    const focus = restoredFocus(restoreScreen(router), productId);
    if (focus === "row") focusRestoredRow(id);
    if (focus === "heading") focusMainHeadingIfLost();
  });
}

async function removeItem(
  router: Router,
  id: string,
  title: string,
  productId: string | null,
): Promise<void> {
  const result = await deleteWorkItem(id);
  if (!result.ok) {
    // 失敗したときは、フォーカスが行き場を失っているときだけ、本文の見出しへ移す。
    // 「…」から消したときは、Radix が残っている「…」へフォーカスを返すので、動かさない。
    // 「見つかりません」の画面では、フォーカスが body に落ちている。
    // 別のタブなどで消してあれば、読み直す。詳細の画面が「見つかりません」になる。
    if (result.reason === "not_found") {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
      return;
    }
    notifyError(DELETE_FAILED_MESSAGE);
    focusMainHeadingIfLost();
    return;
  }
  // 戻すときに書き戻せるよう、中身を手元に残して消す。
  const draft = takeStoredDraft(editDraftKey(id));
  // 「戻る」で、消した項目の「見つかりません」の画面へ戻らないよう、履歴を置き換える。
  // 一覧の読み込みは移動の中で終わる(`defaultStaleReloadMode: "blocking"`)ので、トーストは読み終えてから出る。
  // 消している間にほかの画面へ移っていたら、その画面から動かさず、一覧だけ読み直す。
  if (isOnScreen(router.state.location.pathname, `/items/${id}`)) {
    await router.navigate({ to: "/", replace: true }).catch(() => undefined);
  } else {
    await router.invalidate().catch(() => undefined);
  }
  notifyUndoable(deletedMessage(title), () => {
    void restoreItem(router, id, productId, draft);
  });
}

/**
 * 作業項目を消す関数を返す。消したら一覧へ移り、「元に戻す」を持つトーストを出す。
 *
 * 確認は出さない。戻す機会は、トーストの「元に戻す」である。
 * 消すときに編集の下書きを取り出し、戻したときに書き戻す。
 *
 * @param item 消す作業項目。トーストの文にタイトルを、戻した後のフォーカスにプロダクトを使う。
 * @returns 消す関数。項目が変わらなければ、同じ関数を返す。
 *   関数は、消し終えて一覧へ移るか、失敗を知らせたら解決する Promise を返す(コマンドパレットが待つため)。
 *   消している途中に呼ばれたら、新しくは消さず、消している途中の Promise を返す(パレットが、本当に消し終えるまで待つため)。
 */
export function useDeleteWorkItem(item: {
  readonly id: string;
  readonly title: string;
  readonly productId: string | null;
}): () => Promise<void> {
  const router = useRouter();
  // 消している途中なら、その処理の Promise を返す。部品ごとに1つ持ち、項目が変わっても持ち続ける。
  const [deleteOnce] = useState(() => createSingleFlight<void>());
  const { id, title, productId } = item;
  return useCallback(
    () => deleteOnce(() => removeItem(router, id, title, productId)),
    [deleteOnce, router, id, title, productId],
  );
}
