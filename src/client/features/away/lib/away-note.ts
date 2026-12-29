/** 幕の注記の重さ。ファクトリーの知らせ(`StatusTone`)と同じ3つ。 */
type AwayNoteTone = "action" | "waiting" | "notice";

/** 幕の注記。 */
export type AwayNote = {
  readonly text: string;
  readonly tone: AwayNoteTone;
};

/** 離席を始めたときに、切れていた自動進行を入れたことと、戻ると切になることを言う文。 */
export const AUTO_RUN_TURNED_ON_TEXT =
  "自動進行を有効にしました。戻ると無効になります。";

/** 離席の間に、人が自動進行を切ったことを言う文。戻るときは、その操作を優先して、触らない。 */
export const AUTO_RUN_OFF_TEXT =
  "自動進行は無効です。新しいタスクには着手しません。";

/** 戻る操作が失敗したことを言う文。つながらないときと、サーバーの失敗。幕は残り、もう一度押せる。 */
export const RETURN_FAILED_TEXT = "戻れませんでした。もう一度試してください。";

/** 戻る操作を、サーバーが断ったことを言う文。同じ操作を繰り返しても通らないので、読み込み直しを頼む。 */
export const RETURN_FAILED_RELOAD_TEXT =
  "戻れませんでした。画面を読み込み直してください。";

/**
 * 戻る操作の失敗の種類。
 *
 * - `retry`: つながらないか、サーバーの失敗。もう一度押せば通りうる
 * - `reload`: サーバーが断った(4xx)。古い画面の離席の ID などで、押し直しても通らない
 */
export type ReturnFailure = "retry" | "reload";

/**
 * 離席中の幕に添える注記を1つ決める。
 *
 * 優先は、戻る操作の失敗、ファクトリーが止まっていること、自動進行が切れていること、自動進行を入れたこと、の順である。
 * 失敗は、押した直後の結果なので、いちばん先に出す。トーストは幕の下に隠れうるため、ここに出す。
 * ファクトリーが止まっていること(読み直しの失敗と更新中も含む)は、離れている間に、いちばん知りたいことである。
 * 自動進行が切れているのは、離席が入れた後に、人がほかの入口で切ったときである。戻るときに触らない。
 *
 * @param input `returnFailed` は戻る操作の失敗の種類。失敗していなければ null。`stopped` はファクトリーの知らせ(`factoryStatusLine`)。
 *   `autoRun` は今、自動進行が入っているか。`turnsOffAutoRun` は、戻るときに、離席が入れた自動進行を切に戻すか。
 * @returns 注記。出すものがなければ null。
 */
export function awayNoteOf(input: {
  readonly returnFailed: ReturnFailure | null;
  readonly stopped: AwayNote | null;
  readonly autoRun: boolean;
  readonly turnsOffAutoRun: boolean;
}): AwayNote | null {
  if (input.returnFailed === "retry") {
    return { text: RETURN_FAILED_TEXT, tone: "action" };
  }
  if (input.returnFailed === "reload") {
    return { text: RETURN_FAILED_RELOAD_TEXT, tone: "action" };
  }
  if (input.stopped !== null) return input.stopped;
  if (!input.autoRun) return { text: AUTO_RUN_OFF_TEXT, tone: "action" };
  return input.turnsOffAutoRun
    ? { text: AUTO_RUN_TURNED_ON_TEXT, tone: "notice" }
    : null;
}

/**
 * 戻る操作の失敗の理由から、注記の種類を決める。
 *
 * サーバーが断ったとき(4xx)は、押し直しても通らないので、読み込み直しを頼む。
 * つながらないときと、サーバーの失敗は、もう一度押せば通りうる。
 *
 * @param reason 戻る操作の失敗の理由。
 */
export function returnFailureOf(
  reason: "rejected" | "network" | "server",
): ReturnFailure {
  return reason === "rejected" ? "reload" : "retry";
}
