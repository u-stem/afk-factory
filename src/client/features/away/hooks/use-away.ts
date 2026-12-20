import { useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  notifyDone,
  notifyError,
  notifySuccess,
} from "@/client/components/toaster";
import { returnFromAway, startAway } from "@/client/features/away/api/away-api";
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
  /** 戻る操作が失敗して、幕が残っているか。次に押すまで続く。 */
  readonly returnFailed: boolean;
  /** 今、自動進行が入っているか。 */
  readonly autoRun: boolean;
  /** 離席を始める。切れていた自動進行は、サーバーが同じ書き込みの中で入れる。 */
  readonly start: () => void;
  /** 離席を終える。離席が入れた自動進行は、サーバーが切に戻す。 */
  readonly finish: () => void;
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
 * 離席の状態を読み、離席を始める操作と終える操作を返す。
 *
 * 状態は、サーバーが持つ(ファクトリーの状態の `away`)。複数のタブと読み込み直しで、同じ状態を見る。
 * 始めるときは、サーバーが成功してから、状態を読み直して幕を出す。失敗したら、幕を出さずに、トーストだけで知らせる。
 * 始めたタブは、幕が出たときのパスを、タブごとに覚える。戻るときに、要約へ移るかを決めるため(`returnOutcomeOf`)。
 * 戻るときは、サーバー、画面の移動、読み直しの順に進める。幕は、読み直しが終わるまで出し続ける。
 * 失敗したら、幕を残し、失敗を幕の注記に出す。トーストは、幕の下に隠れうるため。もう一度押せる。
 * 要約へ移らないときは、トーストで知らせる。何も起きていなければ文だけで、起きていれば要約を開く操作を置く。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 */
export function useAway(factory: Factory | null): AwayControl {
  const router = useRouter();
  const navigate = useNavigate();
  const away = factory === null ? null : factory.away;
  const [returning, setReturning] = useState(false);
  // 戻る操作が失敗した離席の ID。次の離席の幕に、前の失敗を出さないよう、ID で持つ。
  const [failedFor, setFailedFor] = useState<string | null>(null);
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
        // 読み直しが終わると、状態が入り、幕が出る。読めなくても投げない(最後に読めた値を出し続ける)。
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
    setFailedFor(null);
    void (async () => {
      const result = await returnFromAway(id);
      if (!result.ok) {
        setFailedFor(id);
        setReturning(false);
        // ほかのタブが先に終えていれば、読み直しで幕が消える。
        await router.invalidate().catch(() => undefined);
        return;
      }
      const outcome = returnOutcomeOf({
        summary: result.summary,
        awayId: id,
        remembered: readRememberedAway(tabStorage()),
        currentPath: router.state.location.pathname,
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
    returnFailed: view !== null && failedFor === view.id,
    autoRun: factory !== null && factory.settings.autoRun,
    start,
    finish,
  };
}
