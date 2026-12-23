import { useRouter } from "@tanstack/react-router";
import { startTransition, useCallback, useMemo, useState } from "react";

import {
  notifyDone,
  notifyError,
  notifyRetryableError,
  notifyUndoable,
} from "@/client/components/toaster";
import {
  acknowledgeIssueChanges,
  cancelWorkItem,
  confirmWorkItem,
  decideLeftoverIssue,
  holdWorkItem,
  type ItemActionResult,
  pauseWorkItem,
  releaseWorkItem,
  requestConflictResolution,
  requestMergedAudit,
  requestRereview,
  requestReviewPost,
  resumeWorkItem,
  retryWorkItem,
  uncancelWorkItem,
  withdrawChangeRequest,
} from "@/client/features/work-items/api/work-items-api";
import { acknowledgeFailureOf } from "@/client/features/work-items/lib/acknowledge-failure";
import { auditRequestFailureOf } from "@/client/features/work-items/lib/audit-request";
import { conflictResolutionFailureOf } from "@/client/features/work-items/lib/conflict-resolution";
import { leftoverDecisionFailureOf } from "@/client/features/work-items/lib/issue-leftover";
import {
  type CallAction,
  CANCELED_REVISION_MESSAGE,
  canceledMessage,
  confirmFailureOf,
  itemActionFailureOf,
  uncancelFailureOf,
} from "@/client/features/work-items/lib/item-actions";
import { rereviewFailureOf } from "@/client/features/work-items/lib/rereview-request";
import { reviewPostFailureOf } from "@/client/features/work-items/lib/review-post-request";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  createKeyedSingleFlight,
  createSingleFlight,
} from "@/client/lib/single-flight";

type Router = ReturnType<typeof useRouter>;

/**
 * 操作する作業項目。中止のトーストの文に、タイトルを使う。
 *
 * `revising` は、今の実行が修正の実行か。修正の実行を中止すると、項目は確認待ちに戻り、元に戻す操作はない。
 */
type Item = {
  readonly id: string;
  readonly title: string;
  readonly revising: boolean;
};

const CALLS = {
  hold: holdWorkItem,
  release: releaseWorkItem,
  pause: pauseWorkItem,
  resume: resumeWorkItem,
  cancel: cancelWorkItem,
  retry: retryWorkItem,
  withdraw: withdrawChangeRequest,
} as const satisfies Record<
  CallAction,
  (id: string) => Promise<ItemActionResult>
>;

// 戻している途中の項目は、重ねて戻さない。「元に戻す」は、トーストが消えた後も、失敗のトーストから押されうるので、モジュールで持つ。
const uncancelOnce = createKeyedSingleFlight<string>();

// その項目の詳細の画面(説明、状況、作業ログのタブ)を開いているか。
function isOnItemPage(router: Router, id: string): boolean {
  const description = router.matchRoute({ to: "/items/$id" });
  const runs = router.matchRoute({ to: "/items/$id/runs" });
  const log = router.matchRoute({ to: "/items/$id/log" });
  return (
    (description !== false && description.id === id) ||
    (runs !== false && runs.id === id) ||
    (log !== false && log.id === id)
  );
}

function uncancel(router: Router, item: Item): Promise<void> {
  return uncancelOnce(item.id, async () => {
    const result = await uncancelWorkItem(item.id);
    if (result.ok) {
      // 戻したことは、状態が中止の前の状態に替わることで伝わるので、トーストは出さない。
      await router.invalidate().catch(() => undefined);
      // 押した「元に戻す」はトーストと一緒に消える。
      // その項目の詳細の画面では、操作の組が入れ替わり、フォーカスを新しい組へ移す(ActionButtons)。
      // ほかの画面では、入れ替わるものがないので、行き場を失ったフォーカスを見出しへ移す。
      if (!isOnItemPage(router, item.id)) focusMainHeadingIfLost();
      return;
    }
    const failure = uncancelFailureOf(result.reason);
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 失敗したときは、操作の組が入れ替わらないことがあるので、行き場を失ったフォーカスを見出しへ移す。
    focusMainHeadingIfLost();
    notifyError(
      failure.message,
      failure.retry
        ? () => {
            void uncancel(router, item);
          }
        : undefined,
    );
  });
}

async function perform(
  router: Router,
  item: Item,
  action: CallAction,
): Promise<void> {
  const result = await CALLS[action](item.id);
  if (!result.ok) {
    const failure = itemActionFailureOf(action, result.reason);
    // 今の状態ではできなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    notifyError(failure.message);
    return;
  }
  // 読み直しに失敗しても、操作はできている。
  await router.invalidate().catch(() => undefined);
  // 結果は、状態の表示とボタンの組が替わることで伝わる。中止だけは、戻す入口として「元に戻す」を持つトーストを出す。
  // 修正の実行の中止は、元に戻せない。項目は確認待ちに戻り、PR は依頼の前のままなので、やめたことだけを伝える。
  if (action === "cancel") {
    if (item.revising) {
      notifyDone(CANCELED_REVISION_MESSAGE);
      return;
    }
    notifyUndoable(canceledMessage(item.title), () => {
      void uncancel(router, item);
    });
  }
}

/** 操作のボタンの状態。`saving` は送っている途中か、`pending` は保存中の表示を出すか(PENDING_DELAY_MS)。 */
export type ActionControl = {
  readonly saving: boolean;
  readonly pending: boolean;
  readonly start: () => Promise<void>;
};

// 送っている途中の状態と、重ねて送らない仕組み。
// 始める関数は、送っている途中に呼ばれたら、新しくは送らず、途中の Promise を返す(ボタンとコマンドパレットが、本当に終わるまで待つため)。
function useSerializedAction(send: () => Promise<void>): ActionControl {
  // 送っている途中なら、その処理の Promise を返す。部品ごとに1つ持ち、項目が変わっても持ち続ける。
  const [once] = useState(() => createSingleFlight<void>());
  const [saving, setSaving] = useState(false);
  const pending = usePendingDelay(saving);
  // `send` は失敗を知らせて解決し、投げないので、終わりの処理は await の後に置く。
  const start = useCallback(async () => {
    setSaving(true);
    await once(send);
    // できたときは、読み直しで状態が替わり、ボタンが消え始める。読み直しはルーターが transition で描く。
    // 送っている途中の表示を下ろすのも transition にして、同じ描画に乗せる。
    // 先に下ろすと、消えていくボタンの文字が、回る印と入れ替わって戻って見えるため。
    startTransition(() => setSaving(false));
  }, [once, send]);
  return useMemo(() => ({ saving, pending, start }), [saving, pending, start]);
}

/**
 * 作業項目の状態を変える操作を返す。上の帯のボタンと ⌘K が使う。
 *
 * 成功したら、読み直しを待って終える。中止だけは、「元に戻す」を持つトーストを出す(修正の実行の中止は、やめたことだけを知らせる)。
 * 失敗したら、エラーのトーストで知らせる。今の状態ではできなかったときは、読み直してから知らせる。
 *
 * @param item 操作する作業項目。
 * @param action 操作。
 * @returns 送っている途中か、保存中の表示を出すか、始める関数。
 *   始める関数は、送っている途中に呼ばれたら、新しくは送らず、途中の Promise を返す(ボタンとコマンドパレットが、本当に終わるまで待つため)。
 */
export function useItemAction(item: Item, action: CallAction): ActionControl {
  const router = useRouter();
  const { id, title, revising } = item;
  const send = useCallback(
    () => perform(router, { id, title, revising }, action),
    [router, id, title, revising, action],
  );
  return useSerializedAction(send);
}

// 結果を読んだ実行の ID を送って、調査を完了にする。失敗は、エラーのトーストで知らせる。
// 完了にした結果は、状態とボタンの組が替わることで伝わるので、トーストは出さない。
async function performConfirm(
  router: Router,
  id: string,
  runId: string | null,
): Promise<void> {
  // 実行の ID を持たないときは、ボタンを出さない(`itemActionsOf`)。⌘K など、ほかの入口から呼ばれても、送らない。
  if (runId === null) return;
  const result = await confirmWorkItem(id, runId);
  if (result.ok) {
    // 読み直しに失敗しても、操作はできている。
    await router.invalidate().catch(() => undefined);
    return;
  }
  const failure = confirmFailureOf(result);
  // 今の状態ではできなかったときは、読み直して今の状態を出してから知らせる。
  if (failure.reload) await router.invalidate().catch(() => undefined);
  notifyError(failure.message);
}

/**
 * 確認待ちの調査を完了にする操作を返す。上の帯のボタンと ⌘K が使う。
 *
 * 人が読んだ結果の実行の ID(`runId`)を送る。やり直した後の新しい結果を、読まずに完了にしないため。
 * 断られたときは、読み直して、サーバーの今の状態を出してから、エラーのトーストで知らせる。
 *
 * @param id 作業項目の ID。
 * @param runId 完了にできる結果の実行の ID(`confirmRunId`)。完了にできなければ null。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useConfirmAction(
  id: string,
  runId: string | null,
): ActionControl {
  const router = useRouter();
  const send = useCallback(
    () => performConfirm(router, id, runId),
    [router, id, runId],
  );
  return useSerializedAction(send);
}

// 頼んでいる途中の項目は、重ねて頼まない。「もう一度試す」は、トーストが消えた後も押されうるので、モジュールで持つ。
const resolveConflictOnce = createKeyedSingleFlight<string>();

// 衝突の解消を頼む。失敗は、エラーのトーストで知らせる。
// 頼んだ結果は、知らせが消え、上の帯のボタンの組が替わることで伝わるので、トーストは出さない。
function resolveConflict(router: Router, id: string): Promise<void> {
  return resolveConflictOnce(id, async () => {
    const result = await requestConflictResolution(id);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 押したボタンは、知らせが消えると、なくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = conflictResolutionFailureOf(result);
    // 今の状態では頼めなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 読み直した画面から、押したボタンが消えることがある(衝突がもうないとき)。行き場を失ったフォーカスを、見出しへ移す。
    focusMainHeadingIfLost();
    if (failure.retry) {
      notifyRetryableError(failure.message, () => {
        void resolveConflict(router, id);
      });
      return;
    }
    notifyError(failure.message);
  });
}

/**
 * 衝突の解消を頼む操作を返す。詳細の知らせの枠のボタンが使う。
 *
 * 成功したら、読み直しを待って終える。トーストは出さない。知らせの文が「頼んであります」に替わり、ボタンが消えることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。今の状態では頼めなかったときは、読み直してから知らせる。
 *
 * @param id 作業項目の ID。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useResolveConflictAction(id: string): ActionControl {
  const router = useRouter();
  const send = useCallback(() => resolveConflict(router, id), [router, id]);
  return useSerializedAction(send);
}

// 投稿を頼んでいる途中の項目は、重ねて頼まない。「もう一度試す」は、トーストが消えた後も押されうるので、モジュールで持つ。
const requestReviewPostOnce = createKeyedSingleFlight<string>();

// 投稿していないレビューを、あとから GitHub に投稿するよう頼む。失敗は、エラーのトーストで知らせる。
// 頼んだ結果は、投稿の行の文が替わり、ボタンが消えることで伝わるので、トーストは出さない。
// 結果を読んだ実行の ID を送る。やり直した後の新しい結果を、読まずに投稿しないため。
function askReviewPost(
  router: Router,
  id: string,
  runId: string,
): Promise<void> {
  return requestReviewPostOnce(id, async () => {
    const result = await requestReviewPost(id, runId);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 押したボタンは、投稿の行の文が替わると、なくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = reviewPostFailureOf(result);
    // 今の状態では頼めなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 読み直した画面から、押したボタンが消えることがある。行き場を失ったフォーカスを、見出しへ移す。
    focusMainHeadingIfLost();
    if (failure.retry) {
      notifyRetryableError(failure.message, () => {
        void askReviewPost(router, id, runId);
      });
      return;
    }
    notifyError(failure.message);
  });
}

/**
 * 投稿していないレビューを、あとから GitHub に投稿するよう頼む操作を返す。結果のタブの「投稿」の行のボタンが使う。
 *
 * 人が読んだ結果の実行の ID(`runId`)を送る。やり直した後の新しい結果を、読まずに投稿しないため。
 * 成功したら、読み直しを待って終える。トーストは出さない。投稿の行の文が替わり、ボタンが消えることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。今の状態では頼めなかったときは、読み直してから知らせる。
 * GitHub で PR を読めなかったときと、通信かサーバーの失敗は、トーストに「もう一度試す」を置く。
 *
 * @param id 作業項目の ID。
 * @param runId 人が読んだ結果の実行の ID。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useRequestReviewPostAction(
  id: string,
  runId: string,
): ActionControl {
  const router = useRouter();
  const send = useCallback(
    () => askReviewPost(router, id, runId),
    [router, id, runId],
  );
  return useSerializedAction(send);
}

// 再レビューを頼んでいる途中の項目は、重ねて頼まない。
const requestRereviewOnce = createKeyedSingleFlight<string>();

// 省いて完了にした再レビューを頼む。失敗は、エラーのトーストで知らせる。
// 頼んだ結果は、知らせの帯の文が再レビューの待ちに替わることで伝わるので、トーストは出さない。
function askRereview(router: Router, id: string): Promise<void> {
  return requestRereviewOnce(id, async () => {
    const result = await requestRereview(id);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 押したボタンは、帯の文が替わると、なくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = rereviewFailureOf(result);
    // 今の状態では頼めなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 読み直した画面から、押したボタンが消えることがある。行き場を失ったフォーカスを、見出しへ移す。
    focusMainHeadingIfLost();
    if (failure.retry) {
      notifyRetryableError(failure.message, () => {
        void askRereview(router, id);
      });
      return;
    }
    notifyError(failure.message);
  });
}

/**
 * 省いて完了にした再レビューを頼む操作を返す。詳細の知らせの帯の「もう一度レビューする」が使う。
 *
 * 成功したら、読み直しを待って終える。トーストは出さない。帯の文が替わることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。今の状態では頼めなかったときは、読み直してから知らせる。
 * GitHub で PR を読めなかったときと、通信かサーバーの失敗は、トーストに「もう一度試す」を置く。
 *
 * @param id 作業項目の ID。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useRequestRereviewAction(id: string): ActionControl {
  const router = useRouter();
  const send = useCallback(() => askRereview(router, id), [router, id]);
  return useSerializedAction(send);
}

// 監査を頼んでいる途中の項目は、重ねて頼まない。
const requestAuditOnce = createKeyedSingleFlight<string>();

// 完了した項目の、マージした PR の監査を頼む。失敗は、エラーのトーストで知らせる。
// 頼んだ結果は、読み直した詳細の「監査」の行が出ることと、「監査する」が消えることで伝わるので、トーストは出さない。
function askAudit(router: Router, id: string): Promise<void> {
  return requestAuditOnce(id, async () => {
    const result = await requestMergedAudit(id);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 選んだ「監査する」は、読み直すとなくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = auditRequestFailureOf(result);
    // 今の状態では頼めなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 読み直した画面から、選んだ「監査する」が消えることがある。行き場を失ったフォーカスを、見出しへ移す。
    focusMainHeadingIfLost();
    notifyError(failure.message);
  });
}

/**
 * 完了した項目の、マージした PR の監査を頼む操作を返す。「…」のメニューと ⌘K が使う。
 *
 * 成功したら、読み直しを待って終える。トーストは出さない。詳細の「監査」の行が出ることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。今の状態では頼めなかったときは、読み直してから知らせる。
 * 頼んでいる途中に呼ばれたら、新しくは頼まず、途中の Promise を返す。押し直しで、監査を2つ足さないため。
 *
 * @param id 作業項目の ID。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useRequestAuditAction(id: string): ActionControl {
  const router = useRouter();
  const send = useCallback(() => askAudit(router, id), [router, id]);
  return useSerializedAction(send);
}

// 確認済みにしている途中の項目は、重ねて送らない。
const acknowledgeOnce = createKeyedSingleFlight<string>();

// 元の Issue の変更の知らせを、確認済みにする。失敗は、エラーのトーストで知らせる。
// 成功は、知らせが消えることで伝わるので、トーストは出さない。
// 画面が見せた変化の時刻を送る。開いた後に見つかった変化は、消えずに残り、読み直した画面に出る。
function acknowledge(
  router: Router,
  id: string,
  latestAt: string | null,
): Promise<void> {
  // 変化を持たないときは、ボタンを出さない。ほかの入口から呼ばれても、送らない。
  if (latestAt === null) return Promise.resolve();
  return acknowledgeOnce(id, async () => {
    const result = await acknowledgeIssueChanges(id, latestAt);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 押したボタンは、知らせが消えると、なくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = acknowledgeFailureOf(result.reason);
    if (failure.reload) await router.invalidate().catch(() => undefined);
    focusMainHeadingIfLost();
    notifyError(failure.message);
  });
}

/**
 * 元の Issue の変更の知らせを、確認済みにする操作を返す。詳細の知らせの枠のボタンが使う。
 *
 * 画面が見せた変化の、いちばん新しい時刻を送る。それより後に見つかった変化は、消えない。
 * 成功したら、読み直しを待って終える。トーストは出さない。知らせが消えることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。項目がなかったときは、読み直してから知らせる。
 *
 * @param id 作業項目の ID。
 * @param latestAt 画面が見せている変化の、いちばん新しい時刻(`issue.changes.latestAt`)。変化がなければ null。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useAcknowledgeIssueChangesAction(
  id: string,
  latestAt: string | null,
): ActionControl {
  const router = useRouter();
  const send = useCallback(
    () => acknowledge(router, id, latestAt),
    [router, id, latestAt],
  );
  return useSerializedAction(send);
}

// 選んでいる途中の項目は、重ねて送らない。「閉じる」と「残す」の両方を続けて押したときも、先に押したほうだけを送る。
const decideLeftoverOnce = createKeyedSingleFlight<string>();

// マージの後に残った元の Issue を、閉じるか残すかを選ぶ。失敗は、エラーのトーストで知らせる。
// 選んだ結果は、知らせの文が替わるか、知らせが消えることで伝わるので、トーストは出さない。
function decideLeftover(
  router: Router,
  id: string,
  action: "close" | "keep",
): Promise<void> {
  return decideLeftoverOnce(id, async () => {
    const result = await decideLeftoverIssue(id, action);
    if (result.ok) {
      // 読み直しに失敗しても、操作はできている。
      await router.invalidate().catch(() => undefined);
      // 押したボタンは、選んだ後になくなる。行き場を失ったフォーカスを、見出しへ移す。
      focusMainHeadingIfLost();
      return;
    }
    const failure = leftoverDecisionFailureOf(result);
    // 今の状態では選べなかったときは、読み直して今の状態を出してから知らせる。
    if (failure.reload) await router.invalidate().catch(() => undefined);
    // 読み直した画面から、押したボタンが消えることがある。行き場を失ったフォーカスを、見出しへ移す。
    focusMainHeadingIfLost();
    if (failure.retry) {
      notifyRetryableError(failure.message, () => {
        void decideLeftover(router, id, action);
      });
      return;
    }
    notifyError(failure.message);
  });
}

/**
 * マージの後に残った元の Issue を、閉じるか残すかを選ぶ操作を返す。詳細の知らせの枠のボタンが使う。
 *
 * 成功したら、読み直しを待って終える。トーストは出さない。閉じるほうは知らせの文が替わり、残すほうは知らせが消えることで伝わるため。
 * 失敗したら、エラーのトーストで知らせる。今の状態では選べなかったときは、読み直してから知らせる。
 *
 * @param id 作業項目の ID。
 * @param action `close` はファクトリーが閉じる。`keep` は残し、もう知らせない。
 * @returns `useItemAction` と同じ、送っている途中か、保存中の表示を出すか、始める関数。
 */
export function useDecideLeftoverIssueAction(
  id: string,
  action: "close" | "keep",
): ActionControl {
  const router = useRouter();
  const send = useCallback(
    () => decideLeftover(router, id, action),
    [router, id, action],
  );
  return useSerializedAction(send);
}
