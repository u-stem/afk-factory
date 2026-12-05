import { useRouter } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  acceptCiExposure,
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

// 押したボタンは、状態が替わると表示ごと消える。行き場を失ったフォーカスを、その行のリポジトリのリンクへ移す。
// 行の目印は、repositories-section.tsx の `data-repository-link`。読み直した画面が描かれてから調べるので、次のフレームで動く。
function focusRowIfLost(fullName: string): void {
  requestAnimationFrame(() => {
    if (!isFocusLost(document.activeElement)) return;
    document
      .querySelector<HTMLElement>(
        `[data-repository-link="${CSS.escape(fullName)}"]`,
      )
      ?.focus({ preventScroll: true });
  });
}

/**
 * リポジトリの CI を確かめ直す関数と、受け入れる関数と、受け入れの確認のダイアログの状態を返す。
 *
 * どちらも、終えたらプロダクトを読み直して、新しい状態を出す。成功しても、トーストは出さない。
 * 確かめ直せなかったときは、理由の文を `failure` に持つ。次に確かめ直すまで残す。
 * 続けて押されても、確かめ直しは1回だけ動かす。
 * 受け入れようとした間に、見つかったものが替わっていたら(409)、読み直してから、エラーのトーストで知らせる。
 * リポジトリかプロダクトがもうなければ(404)、文を出さずに読み直す。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param repository 行のリポジトリ。受け入れでは、画面が見せた見つかったものの鍵(`ci.findingsKey`)を送る。
 * @returns 確かめ直す `recheck`、確かめ直している間か `checking`、それが少し続いたか `pending`、
 *   確かめ直せなかった理由 `failure`(なければ undefined)、受け入れる `accept`、
 *   ダイアログが「進める」で閉じ終えたときに呼ぶ `focusAfterAccept`、ダイアログの開閉 `dialog`。
 */
export function useCiExposure(
  productId: string,
  repository: RepositorySummary,
) {
  const router = useRouter();
  const dialog = useScreenDialog();
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const pending = usePendingDelay(checking);
  const [flight] = useState(() => createSingleFlight<void>());
  // 受け入れの送信と読み直しが終わる Promise。ダイアログが閉じ終えた後、これを待ってからフォーカスを移す。
  const accepting = useRef<Promise<void>>(Promise.resolve());
  const { id, fullName } = repository;
  const { findingsKey } = repository.ci;

  const reload = useCallback(async () => {
    await router.invalidate().catch(() => undefined);
  }, [router]);

  const recheck = useCallback(() => {
    void flight(async () => {
      setChecking(true);
      setFailure(undefined);
      const result = await recheckCiExposure(productId, id);
      if (result.ok || result.reason === "not_found") {
        await reload();
        focusRowIfLost(fullName);
      } else {
        setFailure(ciRecheckFailureMessage(result));
      }
      setChecking(false);
    });
  }, [flight, productId, id, reload, fullName]);

  const accept = useCallback(() => {
    accepting.current = (async () => {
      const result = await acceptCiExposure(productId, id, findingsKey);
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
  }, [productId, id, findingsKey, reload]);

  const focusAfterAccept = useCallback(() => {
    void accepting.current.then(() => focusRowIfLost(fullName));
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
