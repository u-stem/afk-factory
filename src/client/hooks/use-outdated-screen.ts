import { useEffect, useRef, useState } from "react";

import {
  dismissOutdatedScreen,
  notifyOutdatedScreen,
} from "@/client/components/toaster";
import { useScreenActivity } from "@/client/hooks/use-screen-activity";
import { reloadWithinGuard } from "@/client/lib/auto-reload-guard";
import { reloadPlan, trackScreenVersion } from "@/client/lib/outdated-screen";

// 古い画面の様子を見直す間隔(ミリ秒)。ダイアログを閉じた、欄からフォーカスが出た、手を止めて時間が経った、を、この遅れで拾う。
// 見直すのは、画面が古いと分かっている間だけで、読むのは DOM の数か所だけなので、軽い。
const REVIEW_INTERVAL_MS = 1000;

// 今のタブの sessionStorage。使えないブラウザでは、触っただけで例外になる。
function tabStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

// 手の空いた画面が、サーバーの版を自分で確かめる間隔(ミリ秒)。
// ファクトリーの状態の読み直し(`livePollingInterval`)は、作業が進んでいないと止まるので、それだけには頼れない。
// 版を確かめる要求は、読み直しの失敗を知らせる仕組みの外にある。失敗は黙って捨て、画面に何も出さない。
const PROBE_INTERVAL_MS = 60 * 1000;

/**
 * 開いている画面が、動いているサーバーより古くなったら、知らせるか、自分で読み込み直す。
 *
 * 人の手を止めずに済むときは、知らせずに読み込み直す。そうでないときは、トーストで知らせ、待つ(`reloadPlan`)。
 * 知らせを閉じたら、同じ版のサーバーに対しては、出し直さない。自動の読み込み直しは、その後も働く。
 * 規則の SSOT は `docs/ui/principles.md` の「画面が古くなったとき」。
 *
 * 版は、ルートの loader が読んだファクトリーの状態と、自分で確かめた結果のうち、新しく分かったほうを使う。
 *
 * @param loaded ルートの loader が読んだ、サーバーのコミット。読めていないか、サーバーが知らなければ null。
 * @param probe サーバーのコミットを読む関数。失敗は投げてよい(黙って捨てる)。サーバーが知らなければ null を返す。
 */
export function useOutdatedScreen(
  loaded: string | null,
  probe: () => Promise<string | null>,
): void {
  // 最後に分かったコミット。loader が新しく読んだときと、自分で確かめたときに替わる。
  const [commit, setCommit] = useState(loaded);
  const [lastLoaded, setLastLoaded] = useState(loaded);
  if (loaded !== lastLoaded) {
    setLastLoaded(loaded);
    if (loaded !== null) setCommit(loaded);
  }
  useEffect(() => {
    let active = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      probe().then(
        (probed) => {
          if (active && probed !== null) setCommit(probed);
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
  }, [probe]);
  const [baseline, setBaseline] = useState(commit);
  // 描画の中で合わせる。エフェクトで合わせると、古い比べ方で一度描かれるため。
  const tracked = trackScreenVersion(baseline, commit);
  if (tracked.baseline !== baseline) setBaseline(tracked.baseline);
  const { outdated } = tracked;
  const readActivity = useScreenActivity();
  // 知らせを閉じた版のコミット。同じ版では、出し直さない。
  const dismissedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!outdated) return;
    let active = true;
    let notified = false;
    const reload = () => window.location.reload();
    const review = () => {
      const activity = readActivity();
      if (reloadPlan({ outdated, ...activity }) === "reload") {
        if (reloadWithinGuard(tabStorage(), Date.now(), reload)) return;
      }
      // ダイアログの上には出さない。ダイアログの操作を覆わないため。閉じたあとの見直しで出す。
      if (notified || activity.overlayOpen || dismissedFor.current === commit) {
        return;
      }
      notified = true;
      notifyOutdatedScreen(reload, () => {
        // 古くなくなって、自分で消したときも呼ばれる。人が閉じたときだけ覚える。
        if (active) dismissedFor.current = commit;
      });
    };
    review();
    const timer = setInterval(review, REVIEW_INTERVAL_MS);
    document.addEventListener("visibilitychange", review);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", review);
      dismissOutdatedScreen();
    };
  }, [outdated, commit, readActivity]);
}
