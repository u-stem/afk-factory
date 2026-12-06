import { useRouter } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  acceptCiExposure,
  type CiChoice,
  recheckCiExposure,
  type RepositorySummary,
} from "@/client/features/products/api/products-api";
import {
  CI_STALE_MESSAGE,
  ciRecheckFailureMessage,
} from "@/client/features/products/lib/ci-exposure-text";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { isFocusLost } from "@/client/lib/main-content";
import { createSingleFlight } from "@/client/lib/single-flight";

// 行のリポジトリのリンクへフォーカスを移す。行の目印は、repositories-section.tsx の `data-repository-link`。
function focusRowLink(fullName: string): void {
  document
    .querySelector<HTMLElement>(
      `[data-repository-link="${CSS.escape(fullName)}"]`,
    )
    ?.focus({ preventScroll: true });
}

// 押したボタンは、状態が替わると表示ごと消える。行き場を失ったフォーカスを、その行のリポジトリのリンクへ移す。
// 読み直した画面が描かれてから調べるので、次のフレームで動く。
function focusRowIfLost(fullName: string): void {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusRowLink(fullName);
  });
}

// 受け入れが終わった後の移し先。フォーカスが行き場を失っているときだけ移す。待つ間に利用者が別へ移していたら、引き戻さない。
// 「分かったうえで進める」か「進め方を変える」(`data-ci-accept`)がまだ使えるならそこへ、なければ(受け入れて表示が替わったとき)リンクへ移す。
// 目印は、ci-exposure-status.tsx の `data-ci-accept`。
function focusAcceptOrRow(fullName: string): void {
  requestAnimationFrame(() => {
    if (!isFocusLost(document.activeElement)) return;
    const accept = document.querySelector<HTMLElement>(
      `[data-ci-accept="${CSS.escape(fullName)}"]`,
    );
    if (accept !== null && !isFocusLost(accept)) {
      accept.focus({ preventScroll: true });
      return;
    }
    focusRowLink(fullName);
  });
}

/**
 * リポジトリの CI を確かめ直す関数と、受け入れる関数と、受け入れの確認のダイアログの状態を返す。
 *
 * どちらも、終えたらプロダクトを読み直して、新しい状態を出す。成功しても、トーストは出さない。
 * 確かめ直せなかったときは、理由の文を `failure` に持つ。人が次に確かめ直すか、確かめた結果が替わる(`ci.checkedAt` が変わる)まで残す。
 * 続けて押されても、確かめ直しは1回だけ動かす。
 * 結果が替わったら消すのは、古い文が、後で判断が要る状態に戻ったときに現れないため。
 * 受け入れようとした間に、見つかったものが替わっていたら(409)、読み直してから、エラーのトーストで知らせる。
 * リポジトリかプロダクトがもうなければ(404)、文を出さずに読み直す。
 * 通信かサーバーの失敗なら、接続の失敗のトーストで知らせる。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param repository 行のリポジトリ。
 * @returns 確かめ直す `recheck`、確かめ直している間か `checking`、それが少し続いたか `pending`、
 *   確かめ直せなかった理由 `failure`(なければ undefined)、受け入れる `accept`(ダイアログが見せた見つかったものの鍵と、選んだ進め方を渡す)、
 *   ダイアログが「進める」で閉じ終えたときに呼ぶ `focusAfterAccept`、ダイアログの開閉 `dialog`。
 */
export function useCiExposure(
  productId: string,
  repository: RepositorySummary,
) {
  const router = useRouter();
  const dialog = useScreenDialog();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<
    { readonly message: string; readonly checkedAt: string | null } | undefined
  >(undefined);
  const pending = usePendingDelay(checking);
  const [flight] = useState(() => createSingleFlight<void>());
  // 受け入れの送信と読み直しが終わる Promise。ダイアログが閉じ終えた後、これを待ってからフォーカスを移す。
  const accepting = useRef<Promise<void>>(Promise.resolve());
  const { id, fullName } = repository;
  const { checkedAt } = repository.ci;
  // 理由は、失敗したときの確かめた時刻の間だけ見せる。
  const failure = failed?.checkedAt === checkedAt ? failed.message : undefined;

  const reload = useCallback(async () => {
    await router.invalidate().catch(() => undefined);
  }, [router]);

  const recheck = useCallback(() => {
    void flight(async () => {
      setChecking(true);
      setFailed(undefined);
      const result = await recheckCiExposure(productId, id);
      if (result.ok || result.reason === "not_found") {
        await reload();
        focusRowIfLost(fullName);
      } else {
        setFailed({ message: ciRecheckFailureMessage(result), checkedAt });
      }
      setChecking(false);
    });
  }, [flight, productId, id, reload, fullName, checkedAt]);

  const accept = useCallback(
    (findingsKey: string, choice: CiChoice) => {
      accepting.current = (async () => {
        const result = await acceptCiExposure(
          productId,
          id,
          findingsKey,
          choice,
        );
        if (result.ok || result.reason === "not_found") {
          await reload();
          return;
        }
        if (result.reason === "stale") {
          await reload();
          notifyError(CI_STALE_MESSAGE);
          return;
        }
        notifyError(connectionFailureMessage(result.reason));
      })();
    },
    [productId, id, reload],
  );

  const focusAfterAccept = useCallback(() => {
    void accepting.current.then(() => focusAcceptOrRow(fullName));
  }, [fullName]);

  return {
    recheck,
    checking,
    pending,
    failure,
    accept,
    focusAfterAccept,
    dialog,
  };
}
