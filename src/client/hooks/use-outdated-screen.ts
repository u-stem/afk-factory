import { useEffect, useRef, useState } from "react";

import {
  dismissToast,
  notifyOutdatedScreen,
} from "@/client/components/toaster";
import { useScreenActivity } from "@/client/hooks/use-screen-activity";
import { reloadWithinGuard } from "@/client/lib/auto-reload-guard";
import {
  NOTICE_INITIAL,
  type NoticeEvent,
  noticeEventOf,
  type NoticeState,
  stepNotice,
} from "@/client/lib/outdated-notice";
import { reloadPlan, trackScreenVersion } from "@/client/lib/outdated-screen";
import { assetsOutdated, assetUrls } from "@/client/lib/served-assets";

// 古い画面の様子を見直す間隔(ミリ秒)。ダイアログを閉じた、欄からフォーカスが出た、手を止めて時間が経った、を、この遅れで拾う。
// 見直すのは、画面が古いと分かっている間だけで、読むのは DOM の数か所だけなので、軽い。
const REVIEW_INTERVAL_MS = 1000;

// 手の空いた画面が、サーバーの版を自分で確かめる間隔(ミリ秒)。
// ファクトリーの状態の読み直し(`livePollingInterval`)は、作業が進んでいないと止まるので、それだけには頼れない。
// 版を確かめる要求は、読み直しの失敗を知らせる仕組みの外にある。失敗は黙って捨て、画面に何も出さない。
const PROBE_INTERVAL_MS = 60 * 1000;

/** サーバーの版の確かめの結果。分からなかったものは null。 */
export type ServerProbe = {
  /** ファクトリーの状態の `version.commit`。 */
  readonly commit: string | null;
  /** サーバーが今配っている HTML が指す、スクリプトとスタイルシートの URL(`assetUrls`)。 */
  readonly assets: readonly string[] | null;
};

// 今のタブの sessionStorage。使えないブラウザでは、触っただけで例外になる。
function tabStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

/**
 * 開いている画面が、動いているサーバーより古くなったら、知らせるか、自分で読み込み直す。
 *
 * 古いと決める信号は2つある。どちらかが言えば、古い。
 * サーバーのコミットが、最初に読めたものと違う。
 * 画面を開いたときのスクリプトとスタイルシートの URL が、サーバーが今配る HTML のものと違う。後者は本番だけで使う(開発用のサーバーは、ファイルを直すたびに URL が変わる)。
 * 古い画面は、人の手を止めずに済むときは、読み込み直す。そうでないときは、読み込み直すまで、トーストで知らせる(`reloadPlan`、`stepNotice`)。
 * 知らせを人が閉じたら、同じ版のサーバーに対しては、出し直さない。自動の読み込み直しは、その後も働く。
 * 規則の SSOT は `docs/ui/principles.md` の「画面が古くなったとき」。
 *
 * コミットは、ルートの loader が読んだファクトリーの状態と、自分で確かめた結果のうち、新しく分かったほうを使う。
 *
 * @param loaded ルートの loader が読んだ、サーバーのコミット。読めていないか、サーバーが知らなければ null。
 * @param probe サーバーの版を確かめる関数。失敗は投げてよい(黙って捨てる)。
 * @param away 離席中の幕が出ているか。出ている間は、知らせを隠す(`noticeEventOf`)。自動の読み込み直しは止めない。
 */
export function useOutdatedScreen(
  loaded: string | null,
  probe: () => Promise<ServerProbe>,
  away: boolean,
): void {
  // 最後に分かったコミット。loader が新しく読んだときと、自分で確かめたときに替わる。
  const [commit, setCommit] = useState(loaded);
  const [lastLoaded, setLastLoaded] = useState(loaded);
  if (loaded !== lastLoaded) {
    setLastLoaded(loaded);
    if (loaded !== null) setCommit(loaded);
  }
  // 画面を開いたときの資産の URL。開発用のサーバーでは、比べない。
  const [loadedAssets] = useState(() =>
    import.meta.hot === undefined ? assetUrls(document) : null,
  );
  const [assetsStale, setAssetsStale] = useState(false);
  // 確かめの結果が前後して返っても、古く始めた確かめの結果で、新しい結果を上書きしない。
  const started = useRef(0);
  const applied = useRef(0);

  useEffect(() => {
    let active = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      started.current += 1;
      const generation = started.current;
      probe().then(
        (result) => {
          if (!active || generation < applied.current) return;
          applied.current = generation;
          if (result.commit !== null) setCommit(result.commit);
          if (result.assets !== null) {
            setAssetsStale(assetsOutdated(loadedAssets, result.assets));
          }
        },
        () => undefined,
      );
    };
    const timer = setInterval(check, PROBE_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [probe, loadedAssets]);

  const [baseline, setBaseline] = useState(commit);
  // 描画の中で合わせる。エフェクトで合わせると、古い比べ方で一度描かれるため。
  const tracked = trackScreenVersion(baseline, commit);
  if (tracked.baseline !== baseline) setBaseline(tracked.baseline);
  const outdated = tracked.outdated || assetsStale;
  // 知らせを人が閉じた版。同じ版では、出し直さない。
  // 古いと決めた信号の組み合わせは、鍵に入れない。後から信号が加わっても、サーバーは同じ版のままだからである。
  const versionKey = commit ?? "";
  const dismissedFor = useRef<string | null>(null);
  const readActivity = useScreenActivity();

  useEffect(() => {
    if (!outdated) return;
    let active = true;
    let notice: NoticeState = {
      ...NOTICE_INITIAL,
      dismissedByPerson: dismissedFor.current === versionKey,
    };
    // 今出している知らせ。コードで消した知らせが、人が閉じたことに数えられないよう、出すたびに作る。
    let current: { id: string | number; hiddenByCode: boolean } | undefined;
    const reload = () => window.location.reload();
    const handle = (event: NoticeEvent) => {
      const step = stepNotice(notice, event);
      notice = step.state;
      if (step.action === "show") {
        const shown: { id: string | number; hiddenByCode: boolean } = {
          id: "",
          hiddenByCode: false,
        };
        shown.id = notifyOutdatedScreen(reload, () => {
          // コードで消したときも呼ばれる。人が閉じたときだけ、覚える。
          if (!active || shown.hiddenByCode) return;
          dismissedFor.current = versionKey;
          handle("dismissed");
        });
        current = shown;
      } else if (step.action === "hide" && current !== undefined) {
        current.hiddenByCode = true;
        dismissToast(current.id);
        current = undefined;
      }
    };
    // 読み込み直すと決めた後は、見直さない。ページが替わるまでの間に、知らせを出さないため。
    let reloading = false;
    const review = () => {
      if (reloading) return;
      const activity = readActivity();
      if (
        reloadPlan({ outdated, ...activity }) === "reload" &&
        reloadWithinGuard(tabStorage(), Date.now(), reload)
      ) {
        reloading = true;
        return;
      }
      handle(noticeEventOf({ overlayOpen: activity.overlayOpen, away }));
    };
    review();
    const timer = setInterval(review, REVIEW_INTERVAL_MS);
    document.addEventListener("visibilitychange", review);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", review);
      if (current !== undefined) {
        current.hiddenByCode = true;
        dismissToast(current.id);
      }
    };
  }, [outdated, versionKey, readActivity, away]);
}
