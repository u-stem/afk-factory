import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import {
  deleteWorkItem,
  restoreWorkItem,
} from "@/client/features/work-items/api/work-items-api";
import {
  DELETE_FAILED_MESSAGE,
  deletedMessage,
  deletionDestination,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";
import { itemDraftKeys } from "@/client/features/work-items/lib/item-drafts";
import { isScreenOrTabOf } from "@/client/lib/arrival-focus";
import { returnStoredDraft, takeStoredDraft } from "@/client/lib/draft-storage";
import { type ListView, parseListPath } from "@/client/lib/list-paths";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  createKeyedSingleFlight,
  createSingleFlight,
} from "@/client/lib/single-flight";
import { focusRestoredElement } from "@/client/lib/undo-focus";

type Router = ReturnType<typeof useRouter>;

/** 消すときに取り出した下書き。戻すときに、同じキーへ書き戻す。 */
type TakenDraft = { readonly key: string; readonly draft: string | null };

// 戻している途中のタスクは、重ねて戻さない。「元に戻す」は、トーストが消えた後も、別のトーストから押されうるので、モジュールで持つ。
const restoreOnce = createKeyedSingleFlight<string>();

// 戻した行のリンクへ、フォーカスを移す。
// 空の一覧へ戻すときは、一覧が「タスクがない」の表示と入れ替わる(AnimatePresence の mode="wait")。
// 行は、その表示が消える動き(約 150 ms)の後に描かれるので、現れるまで待つ(focusRestoredElement)。
// 行の目印は、work-row-content.tsx の `data-work-item-link`。
function focusRestoredRow(id: string) {
  focusRestoredElement(`[data-work-item-link~="${CSS.escape(id)}"]`);
}

// 戻し終えたときに開いている画面。
// 読み込みの間は、解決済みの位置を読む(`matchRoute` と同じ)。
function restoreScreen(router: Router): RestoreScreen {
  const { location, resolvedLocation } = router.state;
  const list = parseListPath((resolvedLocation ?? location).pathname);
  if (list === undefined) return { kind: "other" };
  return list.productId === undefined
    ? { kind: "all", view: list.view }
    : { kind: "product", productId: list.productId, view: list.view };
}

/** 消すタスクと、消した後に移る先を決める値。 */
type DeletedItem = {
  readonly id: string;
  readonly title: string;
  /** 効いているプロダクトの ID。null なら未定。 */
  readonly productId: string | null;
  /** タスクが並ぶ画面。戻した後に、どの画面に並ぶかを決める。 */
  readonly view: ListView;
  /** 詳細の「戻る」の行き先。消した後に移る一覧を決める(`deletionDestination`)。 */
  readonly backHref: string;
};

function restoreItem(
  router: Router,
  item: DeletedItem,
  drafts: readonly TakenDraft[],
): Promise<void> {
  const { id } = item;
  return restoreOnce(id, async () => {
    const result = await restoreWorkItem(id);
    if (!result.ok) {
      // 見つからないときは、やり直しても戻らない。それ以外は、トーストが消えていても、やり直せるようにする。
      notifyError(
        restoreFailureMessage(result.reason),
        result.reason === "not_found"
          ? undefined
          : () => {
              void restoreItem(router, item, drafts);
            },
      );
      return;
    }
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    for (const { key, draft } of drafts) returnStoredDraft(key, draft);
    // 戻した行が並ぶ一覧なら、その行へ移す。
    // ほかのプロダクトのページでは、戻した行が見えないので、行き場を失ったフォーカスを見出しへ移す。
    // 一覧のない画面では、フォーカスを動かさない。
    const focus = restoredFocus(restoreScreen(router), item);
    if (focus === "row") focusRestoredRow(id);
    if (focus === "heading") focusMainHeadingIfLost();
  });
}

async function removeItem(router: Router, item: DeletedItem): Promise<void> {
  const { id, title } = item;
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
  const drafts = itemDraftKeys(id).map((key) => ({
    key,
    draft: takeStoredDraft(key),
  }));
  // 「戻る」で、消したタスクの「見つかりません」の画面へ戻らないよう、履歴を置き換える。
  // 一覧の読み込みは移動の中で終わる(`defaultStaleReloadMode: "blocking"`)ので、トーストは読み終えてから出る。
  // 詳細のどのタブから消しても移る。消している間にほかの画面へ移っていたら、その画面から動かさず、一覧だけ読み直す。
  // 移る先は、詳細を開く前の一覧(「戻る」の行き先)にする。
  if (isScreenOrTabOf(router.state.location.pathname, `/items/${id}`)) {
    await router
      .navigate({
        href: deletionDestination(item.backHref, item.view),
        replace: true,
      })
      .catch(() => undefined);
  } else {
    await router.invalidate().catch(() => undefined);
  }
  notifyUndoable(deletedMessage(title), () => {
    void restoreItem(router, item, drafts);
  });
}

/**
 * タスクを消す関数を返す。消したら、詳細を開く前の一覧へ移り、「元に戻す」を持つトーストを出す。
 *
 * 確認は出さない。戻す機会は、トーストの「元に戻す」である。
 * 消すときに、編集と修正依頼の下書きを取り出し(`itemDraftKeys`)、戻したときに書き戻す。
 *
 * @param item 消すタスク。トーストの文にタイトルを、戻した後のフォーカスにプロダクトと並ぶ画面を、移る先に「戻る」の行き先を使う。
 * @returns 消す関数。タスクが変わらなければ、同じ関数を返す。
 *   関数は、消し終えて一覧へ移るか、失敗を知らせたら解決する Promise を返す(コマンドパレットが待つため)。
 *   消している途中に呼ばれたら、新しくは消さず、消している途中の Promise を返す(パレットが、本当に消し終えるまで待つため)。
 */
export function useDeleteWorkItem(item: DeletedItem): () => Promise<void> {
  const router = useRouter();
  // 消している途中なら、その処理の Promise を返す。部品ごとに1つ持ち、タスクが変わっても持ち続ける。
  const [deleteOnce] = useState(() => createSingleFlight<void>());
  const { id, title, productId, view, backHref } = item;
  return useCallback(
    () =>
      deleteOnce(() =>
        removeItem(router, { id, title, productId, view, backHref }),
      ),
    [deleteOnce, router, id, title, productId, view, backHref],
  );
}
