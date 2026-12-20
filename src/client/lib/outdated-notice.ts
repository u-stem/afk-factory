/**
 * 画面の古さの知らせ(トースト)を、出すか、隠すかを決める小さな状態機械。DOM にも sonner にも触らない。
 *
 * 知らせには、2つの別の理由で出ていない状態がある。
 * 人が閉じた(`dismissedByPerson`)ことと、ダイアログが開いている間、隠している(`shown` が偽で、閉じられてはいない)ことである。
 * 前者は、同じ版のサーバーに対して、二度と出さない。後者は、ダイアログが閉じたら、また出す。
 * 隠すためにトーストを消したことを、人が閉じたこととして数えないよう、2つを分けて持つ。
 */

/** 知らせの状態。 */
export type NoticeState = {
  /** 知らせが今出ているか。 */
  readonly shown: boolean;
  /** 人が閉じたか。閉じたら、同じ版のサーバーに対しては、出し直さない。 */
  readonly dismissedByPerson: boolean;
};

/** 知らせのきっかけ。 */
export type NoticeEvent =
  /** 画面は古く、ダイアログなどは開いていない。 */
  | "free"
  /** 画面は古く、ダイアログなどが開いている。 */
  | "overlay"
  /** 人が、知らせを閉じた。 */
  | "dismissed";

/** 知らせの状態に対して、行うこと。 */
export type NoticeAction = "show" | "hide" | "none";

/** 画面が古いと分かる前の状態。 */
export const NOTICE_INITIAL: NoticeState = {
  shown: false,
  dismissedByPerson: false,
};

/**
 * きっかけに応じて、知らせの次の状態と、行うことを決める。
 *
 * @param state 今の状態。
 * @param event きっかけ。
 * @returns 次の状態と、トーストに対して行うこと。
 */
export function stepNotice(
  state: NoticeState,
  event: NoticeEvent,
): { readonly state: NoticeState; readonly action: NoticeAction } {
  if (event === "dismissed") {
    return {
      state: { shown: false, dismissedByPerson: true },
      action: "none",
    };
  }
  if (event === "overlay") {
    return state.shown
      ? { state: { ...state, shown: false }, action: "hide" }
      : { state, action: "none" };
  }
  if (state.shown || state.dismissedByPerson) return { state, action: "none" };
  return { state: { ...state, shown: true }, action: "show" };
}

/**
 * 画面の様子から、知らせのきっかけ(`free` か `overlay`)を決める。
 *
 * ダイアログなどが開いているときと、離席中の幕が出ているときは、知らせを隠す。
 * 幕は、トーストの上に重なるので、知らせが押せなくなり、見えもしないため。
 * 幕は、自動の読み込み直しは止めない(`overlayOpen` に数えない)。読み込み直せないときだけ、知らせを隠す。
 *
 * @param state `overlayOpen` はダイアログなどが開いているか。`away` は離席中の幕が出ているか。
 */
export function noticeEventOf(state: {
  readonly overlayOpen: boolean;
  readonly away: boolean;
}): "free" | "overlay" {
  return state.overlayOpen || state.away ? "overlay" : "free";
}
