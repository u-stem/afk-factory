import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { readGithubNow } from "@/client/features/factory/api/factory-api";
import {
  githubSyncAvailable,
  githubSyncFailureToast,
  type GithubSyncKinds,
  type GithubSyncProgress,
  githubSyncProgress,
  type GithubSyncSummary,
  githubSyncSummary,
  type GithubSyncWait,
  githubSyncWait,
} from "@/client/features/factory/lib/github-sync";
import type { GithubIntake } from "@/shared/api-types";

/** ラベルを付けた Issue と PR の同期。上の帯の「同期」と ⌘K が、同じものを使う。 */
export type GithubSync = {
  /** 「同期」を出すか。ファクトリーを読めていないときと、2つの設定が両方とも切れているときは出さない。 */
  readonly available: boolean;
  /** 押した同期を、頼んでから読み終えるまでの間か。5分ごとの自動の読み込みでは true にならない。 */
  readonly syncing: boolean;
  /** 入っている種類の、同期の様子。ファクトリーを読めていなければ undefined。 */
  readonly summary: GithubSyncSummary | undefined;
  /** 同期を頼む。出さないときと、押した同期を読み終える前は、何もしない。 */
  readonly sync: () => void;
};

// 押した後の答えと、答えが届いたときにルートの loader が読んでいた様子。読み直した様子が届いたら、答えを捨てる。
type Answer = { readonly base: GithubIntake; readonly view: GithubIntake };

/**
 * ラベルを付けた Issue と PR の同期を持つ。アプリの枠で1つだけ持ち、上の帯の「同期」と ⌘K で共有する。
 *
 * 押すと、サーバーに読むよう頼み、答えの様子をすぐ使ってから、ルートの loader を読み直す。
 * 読んでいる間は、ファクトリーの状態の読み直しが続く(`livePollingInterval`)ので、読み終えた様子と、足された項目が届く。
 * 押してから、答えが読むと言った種類を読み終えるまでを、同期の間(`syncing`)とする(`githubSyncProgress`)。
 * 頼めなかったときと、押した同期で読めなかったものがあったときは、エラーのトーストで知らせる。読み終えたときは、知らせない。
 *
 * @param intake ルートの loader が読んだ、読み込みの様子。ファクトリーを読めていなければ undefined。
 * @param kinds 種類ごとの入切。スイッチを押した直後の値を渡す。出すかと、様子のまとめに使う。
 * @returns 同期の様子と、頼む関数。
 */
export function useGithubSync(
  intake: GithubIntake | undefined,
  kinds: GithubSyncKinds,
): GithubSync {
  const router = useRouter();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [sending, setSending] = useState(false);
  // 答えが読むと言った種類と、そのときの時刻。読み終えるまで持つ。
  const [wait, setWait] = useState<GithubSyncWait | null>(null);
  // 押した同期を読み終えた回で、読めなかったもの。描画の後にトーストで知らせるために持つ。
  const [finished, setFinished] = useState<GithubSyncProgress | null>(null);
  // 答えが届いたときの、loader の様子。頼んでいる間に読み直しが届いても、届いた後の様子と比べるため。
  const latestIntake = useRef(intake);
  useLayoutEffect(() => {
    latestIntake.current = intake;
  });

  if (answer !== null && answer.base !== intake) setAnswer(null);
  const shown = answer?.view ?? intake;
  const summary =
    shown === undefined ? undefined : githubSyncSummary(shown, kinds);
  const available = intake !== undefined && githubSyncAvailable(kinds);
  // 読み終えたら、同期の間を終える。描画中に前の値と比べて直す(React が勧める、エフェクトを使わない書き方)。
  // 答えの様子(`shown`)ではなく、loader が読んだ様子で決める。答えは、頼んだ直後の様子で、読み終えたことを含まないため。
  if (wait !== null) {
    const progress =
      intake === undefined ? null : githubSyncProgress(wait, intake);
    if (progress === null || progress.done) {
      setWait(null);
      if (progress !== null) setFinished(progress);
    }
  }

  useEffect(() => {
    const message =
      finished === null ? null : githubSyncFailureToast(finished.failures);
    if (message !== null) notifyError(message);
  }, [finished]);

  async function send() {
    setSending(true);
    setFinished(null);
    const view = await readGithubNow();
    setSending(false);
    if (view === undefined) {
      notifyError("GitHub と同期できませんでした。もう一度お試しください。");
      return;
    }
    const base = latestIntake.current;
    if (base !== undefined) setAnswer({ base, view });
    setWait(githubSyncWait(view));
    void router.invalidate();
  }

  const syncing = sending || wait !== null;
  return {
    available,
    syncing,
    summary,
    sync: () => {
      if (!available || syncing) return;
      void send();
    },
  };
}
