import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  cancelUpdate,
  type Factory,
  reserveUpdate,
  type UpdateRequestResult,
} from "@/client/features/factory/api/factory-api";
import { factoryAnswers } from "@/client/features/factory/lib/factory-answers";

type Update = Factory["update"];

/** 押した直後から、ルートの loader が読み直すまで、サーバーの状態の代わりに出す状態。 */
type Pending = {
  /** 出す状態。 */
  readonly view: Update;
  /** 押したときの、ルートの loader の `update`。これと違うものが届いたら、サーバーの状態に戻す。 */
  readonly base: Update;
  /**
   * 要求と、その後の読み直しが済んだか。済む前に届いた読み直しは、押す前に始まったものかもしれない。
   * 読み直しがサーバーに届かなかったときだけ、済んだ後も、この状態を残す(読み直した状態が届くまで)。
   */
  readonly settled: boolean;
};

// 更新を始められる状態なら、予約した後の状態。
function reservedView(update: Update): Update | null {
  if (update.kind === "available" && update.blocker === null) {
    return { kind: "waiting", tag: update.tag };
  }
  if (update.kind === "failed" && update.retry !== null) {
    return { kind: "waiting", tag: update.retry.tag };
  }
  return null;
}

// 予約している状態なら、取り消した後の状態。
function cancelledView(update: Update): Update | null {
  return update.kind === "waiting"
    ? { kind: "available", tag: update.tag, blocker: null }
    : null;
}

const FAILURE_TEXTS = {
  start: {
    conflict: "いまは更新を始められません。画面を読み直しました。",
    failed: "更新を始められませんでした。もう一度お試しください。",
  },
  cancel: {
    conflict: "更新はもう始まっています。取り消せません。",
    failed: "取り消せませんでした。もう一度お試しください。",
  },
} as const;

/**
 * 設定の「版」の行の、「更新する」と「取り消す」を扱う。
 *
 * 押したらすぐ、状態を次の状態へ替える(予約したか、取り消したか)。サーバーの答えを待たない。
 * 答えが失敗なら、前の状態へ戻して、エラーのトーストを出す。成功なら、サーバーの答えの状態を出す。
 * どちらも、ルートの loader を読み直す。読み直した状態が届いたら、それを出す。
 * 読み直しが届くまでの間に、押す前に始まった読み直しが先に届いても、押す前の状態へは戻さない(`Pending.settled`)。
 *
 * 要求の途中で、もう一度押しても、何も送らない。予約してすぐ取り消すような、続けて押した2回を、別の操作にしないため。
 * 要求が済めば、読み直しを待たずに、次の押下を受ける。
 *
 * @param update ルートの loader が読んだ、更新の状態。
 * @returns `shown` は今出す状態。`act` は押したときに呼ぶ関数。
 */
export function useUpdateControl(update: Update): {
  shown: Update;
  act: (action: "start" | "cancel") => Promise<void>;
} {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const working = useRef(false);
  const generation = useRef(0);

  // 読み直した状態が届いたら、サーバーの状態に戻す。描画の中で合わせる(エフェクトだと、古い状態で一度描かれる)。
  if (pending !== null && pending.settled && update !== pending.base) {
    setPending(null);
  }
  const shown = pending === null ? update : pending.view;

  async function perform<T>(
    action: "start" | "cancel",
    optimistic: Update,
    call: () => Promise<UpdateRequestResult<T>>,
    answered: (value: T) => Update,
  ) {
    generation.current += 1;
    const mine = generation.current;
    working.current = true;
    setPending({ view: optimistic, base: update, settled: false });
    const result = await call().finally(() => {
      // 読み直しを待たずに、次の押下を受ける。読み直しが遅くても、押した直後の操作を、捨てないため。
      working.current = false;
    });
    if (result.ok) {
      const view = answered(result.value);
      setPending((current) => (current === null ? null : { ...current, view }));
    } else {
      setPending(null);
      notifyError(FAILURE_TEXTS[action][result.reason]);
    }
    const answeredAfter = Date.now();
    await router.invalidate().catch(() => undefined);
    // 読み直しの間に、次の操作を始めていたら、その操作の状態を、ここでは替えない。
    if (generation.current !== mine) return;
    // 要求の後に、サーバーが読み直しに答えたなら、今のサーバーの状態に戻す。
    // サーバーの状態が押す前と同じでも(予約がすぐ捨てられたときなど)、押した後の状態を出し続けないため。
    const answers = factoryAnswers.snapshot();
    const fresh =
      !answers.failing &&
      answers.answeredAt !== null &&
      answers.answeredAt >= answeredAfter;
    setPending((current) =>
      current === null || fresh ? null : { ...current, settled: true },
    );
  }

  const act = async (action: "start" | "cancel") => {
    if (working.current) return;
    if (action === "start") {
      const optimistic = reservedView(shown);
      if (optimistic === null) return;
      await perform(action, optimistic, reserveUpdate, (value) => value);
      return;
    }
    const optimistic = cancelledView(shown);
    if (optimistic === null) return;
    await perform(action, optimistic, cancelUpdate, () => optimistic);
  };

  return { shown, act };
}
