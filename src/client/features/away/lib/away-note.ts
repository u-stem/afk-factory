/** 幕の注記の重さ。ファクトリーの知らせ(`StatusTone`)と同じ3つ。 */
type AwayNoteTone = "action" | "waiting" | "notice";

/** 幕の注記。 */
export type AwayNote = {
  readonly text: string;
  readonly tone: AwayNoteTone;
};

/** 離席を始めたときに、切れていた自動進行を入れたことと、戻ると切になることを言う文。 */
export const AUTO_RUN_TURNED_ON_TEXT =
  "自動進行を入れました。戻ると切になります。";

/** 離席の間に、人が自動進行を切ったことを言う文。戻るときは、その操作を優先して、触らない。 */
export const AUTO_RUN_OFF_TEXT =
  "自動進行は切れています。新しい項目には着手しません。";

/** 戻る操作が失敗したことを言う文。幕は残り、もう一度押せる。 */
export const RETURN_FAILED_TEXT = "戻れませんでした。もう一度お試しください。";

/**
 * 離席中の幕に添える注記を1つ決める。
 *
 * 優先は、戻る操作の失敗、ファクトリーが止まっていること、自動進行が切れていること、自動進行を入れたこと、の順である。
 * 失敗は、押した直後の結果なので、いちばん先に出す。トーストは幕の下に隠れうるため、ここに出す。
 * ファクトリーが止まっていること(読み直しの失敗と更新中も含む)は、離れている間に、いちばん知りたいことである。
 * 自動進行が切れているのは、離席が入れた後に、人がほかの入口で切ったときである。戻るときに触らない。
 *
 * @param input `returnFailed` は戻る操作が失敗したか。`stopped` はファクトリーの知らせ(`factoryStatusLine`)。
 *   `autoRun` は今、自動進行が入っているか。`turnsOffAutoRun` は、戻るときに、離席が入れた自動進行を切に戻すか。
 * @returns 注記。出すものがなければ null。
 */
export function awayNoteOf(input: {
  readonly returnFailed: boolean;
  readonly stopped: AwayNote | null;
  readonly autoRun: boolean;
  readonly turnsOffAutoRun: boolean;
}): AwayNote | null {
  if (input.returnFailed) return { text: RETURN_FAILED_TEXT, tone: "action" };
  if (input.stopped !== null) return input.stopped;
  if (!input.autoRun) return { text: AUTO_RUN_OFF_TEXT, tone: "action" };
  return input.turnsOffAutoRun
    ? { text: AUTO_RUN_TURNED_ON_TEXT, tone: "notice" }
    : null;
}
