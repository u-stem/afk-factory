import { useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  notifyDone,
  notifyError,
  notifySuccess,
} from "@/client/components/toaster";
import { returnFromAway, startAway } from "@/client/features/away/api/away-api";
import {
  type ReturnFailure,
  returnFailureOf,
} from "@/client/features/away/lib/away-note";
import {
  OPEN_SUMMARY_LABEL,
  returnOutcomeOf,
  STAYED_TEXT,
} from "@/client/features/away/lib/away-return";
import {
  forgetAway,
  readRememberedAway,
  rememberAway,
} from "@/client/features/away/lib/away-tab-memory";
import {
  type AwayTrack,
  effectiveAwayOf,
  NO_TRACK,
  settleTrack,
} from "@/client/features/away/lib/away-track";
import type { ScreenActivity } from "@/client/hooks/use-screen-activity";
import { tabStorage } from "@/client/lib/tab-storage";
import type { AwayView, Factory } from "@/shared/api-types";

// 離席を始められなかったときの、トーストの文。幕は出ない。
const START_FAILED_TEXT =
  "離席を始められませんでした。もう一度お試しください。";

/** 離席の状態と操作。アプリの枠が1回だけ作り、サイドバーの行、⌘K、離席中の幕で共有する。 */
export type AwayControl = {
  /** 幕に出す離席の様子。戻る操作の間は、終える前の様子。幕が出ていなければ null。 */
  readonly view: AwayView | null;
  /** 戻る操作をして、終わるのを待っているところか。 */
  readonly returning: boolean;
  /** 戻る操作が失敗して、幕が残っているときの、失敗の種類。次に押すまで続く。失敗していなければ null。 */
  readonly returnFailed: ReturnFailure | null;
  /** 今、自動進行が入っているか。 */
  readonly autoRun: boolean;
  /** 離席を始める。切れていた自動進行は、サーバーが同じ書き込みの中で入れる。 */
  readonly start: () => void;
  /** 離席を終える。離席が入れた自動進行は、サーバーが切に戻す。 */
  readonly finish: () => void;
};

/**
 * 離席の状態を読み、離席を始める操作と終える操作を返す。
 *
 * 状態は、サーバーが持つ(ファクトリーの状態の `away`)。複数のタブと読み込み直しで、同じ状態を見る。
 * 始めるときは、サーバーが成功してから、幕を出す。失敗したら、幕を出さずに、トーストだけで知らせる。
 * 状態の読み直しは、飛行中の古い読みを待つので、操作の後に読み直しても、古い値が残ることがある。
 * そのため、サーバーの答え(始めた離席の様子、終えた離席の ID)を、読み直しの値より先に使う(`effectiveAwayOf`)。
 * 始めたタブは、幕が出たときのパスを、タブごとに覚える。戻るときに、要約へ移るかを決めるため(`returnOutcomeOf`)。
 * 戻るときは、サーバー、画面の移動、読み直しの順に進める。幕は、読み直しが終わるまで出し続ける。
 * 幕の下に、開いているダイアログか、保存していない入力があれば、要約へ移らず、トーストから開けるようにする。
 * 失敗したら、幕を残し、失敗を幕の注記に出す。トーストは、幕の下に隠れうるため。もう一度押せる。
 * 要約へ移らないときは、トーストで知らせる。何も起きていなければ文だけで、起きていれば要約を開く操作を置く。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @param readActivity 人が画面を使っている様子を読む関数(`useScreenActivity`)。戻った後に移ってよいかを決めるのに使う。
 */
export function useAway(
  factory: Factory | null,
  readActivity: () => ScreenActivity,
): AwayControl {
  const router = useRouter();
  const navigate = useNavigate();
  const loaded = factory === null ? null : factory.away;
  const [returning, setReturning] = useState(false);
  // 戻る操作が失敗した離席の ID と、失敗の種類。次の離席の幕に、前の失敗を出さないよう、ID で持つ。
  const [failed, setFailed] = useState<{
    readonly id: string;
    readonly kind: ReturnFailure;
  } | null>(null);
  // このタブが、自分の操作の結果として知っていること。読み直しの値が追いついたら、始めた答えを捨てる。
  const [track, setTrack] = useState<AwayTrack>(NO_TRACK);
  const settled = settleTrack(loaded, track);
  if (settled !== track) setTrack(settled);
  const away = effectiveAwayOf(loaded, settled);
  // 戻る操作の間は、サーバーが離席を終えて、状態が空になっても、幕に終える前の様子を出す。
  const [held, setHeld] = useState(away);
  if (away !== null && away !== held) setHeld(away);
  const starting = useRef(false);

  const view = away ?? (returning ? held : null);

  const start = () => {
    if (starting.current || view !== null) return;
    starting.current = true;
    void (async () => {
      try {
        const result = await startAway();
        if (!result.ok) {
          notifyError(START_FAILED_TEXT);
          return;
        }
        rememberAway(tabStorage(), {
          id: result.away.id,
          path: router.state.location.pathname,
        });
        // 答えの様子で、すぐ幕を出す。読み直しが追いついたら、読み直しの値に替わる。
        setTrack((before) => ({ ...before, started: result.away }));
        await router.invalidate().catch(() => undefined);
      } finally {
        starting.current = false;
      }
    })();
  };

  const finish = () => {
    if (returning || view === null) return;
    const { id } = view;
    setReturning(true);
    setFailed(null);
    void (async () => {
      const result = await returnFromAway(id);
      if (!result.ok) {
        setFailed({ id, kind: returnFailureOf(result.reason) });
        setReturning(false);
        // ほかのタブが先に終えていれば、読み直しで幕が消える。
        await router.invalidate().catch(() => undefined);
        return;
      }
      // 古い値の読み直しが後から届いても、終えた離席を、幕に出し直さない。
      setTrack((before) => ({ ...before, endedId: id }));
      const activity = readActivity();
      const outcome = returnOutcomeOf({
        summary: result.summary,
        awayId: id,
        remembered: readRememberedAway(tabStorage()),
        currentPath: router.state.location.pathname,
        // 幕は、ダイアログに数えない。幕の下に残ったダイアログと、保存していない入力を、失わないため。
        busy: activity.overlayOpen || activity.dirty,
      });
      if (outcome.kind === "go") {
        await navigate({ to: "/welcome-back" }).catch(() => undefined);
      }
      await router.invalidate().catch(() => undefined);
      forgetAway(tabStorage());
      setReturning(false);
      if (outcome.kind === "nothing") notifyDone(outcome.message);
      if (outcome.kind === "stay") {
        notifySuccess(STAYED_TEXT, {
          label: OPEN_SUMMARY_LABEL,
          onClick: () => void navigate({ to: "/welcome-back" }),
        });
      }
    })();
  };

  return {
    view,
    returning,
    returnFailed: view !== null && failed?.id === view.id ? failed.kind : null,
    autoRun: factory !== null && factory.settings.autoRun,
    start,
    finish,
  };
}
