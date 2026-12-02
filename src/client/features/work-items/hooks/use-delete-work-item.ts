import { useRouter } from "@tanstack/react-router";
import { useCallback, useRef } from "react";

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
  restoreFailureMessage,
} from "@/client/features/work-items/lib/deletion";
import { editDraftKey } from "@/client/features/work-items/lib/edit-form";
import {
  findMainHeading,
  focusMainHeading,
  isFocusLost,
} from "@/client/lib/main-content";

type Router = ReturnType<typeof useRouter>;

// 戻している途中の項目。「元に戻す」は、トーストが消えた後も、別のトーストから押されうるので、モジュールで持つ。
const restoring = new Set<string>();

// 戻した行のリンクへ、フォーカスを移す。押した「元に戻す」は、トーストと一緒に消えるため。
// 行が画面の外にあれば、見える位置までスクロールする。
// 空の一覧へ戻すときは、一覧が「項目がない」の表示と入れ替わる(AnimatePresence の mode="wait")。
// 行は、その表示が消える動き(約 150 ms)の後に描かれるので、1 フレームでは早い。
// 行が現れるまで毎フレーム探す。待つのは最大 60 フレーム(約 1 秒)で、見つからなければ諦める。
const RESTORED_ROW_MAX_FRAMES = 60;

function focusRestoredRow(id: string, framesLeft = RESTORED_ROW_MAX_FRAMES) {
  requestAnimationFrame(() => {
    // 待っている間にほかへ移っていたら、引き戻さない。
    // 押した「元に戻す」が消えた直後は、フォーカスが行き場を失っているか、本文の見出しにある。
    const active = document.activeElement;
    const stillWhereUndoLeft =
      isFocusLost(active) || active === findMainHeading();
    if (!stillWhereUndoLeft) return;
    const row = document.querySelector<HTMLElement>(
      `[data-work-item-link="${CSS.escape(id)}"]`,
    );
    if (row !== null) {
      row.focus();
      return;
    }
    if (framesLeft > 1) focusRestoredRow(id, framesLeft - 1);
  });
}

// フォーカスが行き場を失っているときだけ、本文の見出しへ移す。
// 「…」から消したときは、Radix が残っている「…」へフォーカスを返すので、動かさない。
// 「見つかりません」の画面では、フォーカスが body に落ちている。
function focusMainHeadingIfLost() {
  // 読み直した画面が描かれてから調べる。
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusMainHeading();
  });
}

async function restoreItem(
  router: Router,
  id: string,
  draft: string | null,
): Promise<void> {
  if (restoring.has(id)) return;
  restoring.add(id);
  try {
    const result = await restoreWorkItem(id);
    if (!result.ok) {
      // 見つからないときは、やり直しても戻らない。それ以外は、トーストが消えていても、やり直せるようにする。
      notifyError(
        restoreFailureMessage(result.reason),
        result.reason === "not_found"
          ? undefined
          : () => {
              void restoreItem(router, id, draft);
            },
      );
      return;
    }
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    returnStoredDraft(editDraftKey(id), draft);
    // ほかの画面にいるときは、フォーカスを動かさない。
    if (router.state.location.pathname === "/") focusRestoredRow(id);
  } finally {
    restoring.delete(id);
  }
}

async function removeItem(
  router: Router,
  id: string,
  title: string,
): Promise<void> {
  const result = await deleteWorkItem(id);
  if (!result.ok) {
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
  if (router.state.location.pathname === `/items/${id}`) {
    await router.navigate({ to: "/", replace: true }).catch(() => undefined);
  } else {
    await router.invalidate().catch(() => undefined);
  }
  notifyUndoable(deletedMessage(title), () => {
    void restoreItem(router, id, draft);
  });
}

/**
 * 作業項目を消す関数を返す。消したら一覧へ移り、「元に戻す」を持つトーストを出す。
 *
 * 確認は出さない。戻す機会は、トーストの「元に戻す」である。
 * 消すときに編集の下書きを取り出し、戻したときに書き戻す。
 *
 * @param item 消す作業項目。トーストの文に、タイトルを使う。
 * @returns 消す関数。項目が変わらなければ、同じ関数を返す。
 *   関数は、消し終えて一覧へ移るか、失敗を知らせたら解決する Promise を返す(コマンドパレットが待つため)。
 *   消している途中に呼ばれたら、新しくは消さず、消している途中の Promise を返す(パレットが、本当に消し終えるまで待つため)。
 */
export function useDeleteWorkItem(item: {
  readonly id: string;
  readonly title: string;
}): () => Promise<void> {
  const router = useRouter();
  // 消している途中の処理。終わったら空に戻す。
  const deleting = useRef<Promise<void> | null>(null);
  const { id, title } = item;
  return useCallback(() => {
    if (deleting.current !== null) return deleting.current;
    const running = removeItem(router, id, title).finally(() => {
      deleting.current = null;
    });
    deleting.current = running;
    return running;
  }, [router, id, title]);
}
