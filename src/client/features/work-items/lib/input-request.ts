import { z } from "zod";

import type {
  CompleteNoChangeResult,
  ContinueResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  type AnswerChoice,
  answersToSend,
  type Question,
} from "@/client/features/work-items/lib/question-answers";
import {
  connectionFailureMessage,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import {
  COMPLETE_NO_CHANGE_CONFLICT_TEXTS,
  CONTINUE_CONFLICT_TEXTS,
} from "@/shared/action-conflict-text";
import { describeFieldError } from "@/shared/field-error-text";

/**
 * カードが、人に答えてもらう問い。
 *
 * 続けた後に中止して元に戻すと、サーバーは、前に渡した文を補足として持つ。答えはその文に入っているので、問いは出さない。出すと、答えが二重に付く。
 *
 * @param stop 開いた止まり。
 * @returns 要点の問い。要点がないか、前に渡した文があれば空。
 */
export function questionsOfStop(stop: {
  readonly note: string | null;
  readonly brief: { readonly questions: readonly Question[] } | null;
}): readonly Question[] {
  return stop.note === null ? (stop.brief?.questions ?? []) : [];
}

/**
 * 勧めを、選んでおかない問い。印だけを見せるときの、選びの元にする。
 *
 * 入力待ちは、エージェントが決められずに止まった場面である。人が選んでいない勧めを、人の答えとして次の実行に渡さない。
 *
 * @param questions 要点の問い。
 */
export function withoutDefaults(
  questions: readonly Question[],
): readonly Question[] {
  return questions.map((question) => ({ ...question, recommended: null }));
}

/**
 * 「続ける」で渡す文。「決めること」への答えを1件1行で並べ、その後に、人が書いた補足を置く。
 *
 * 続きの実行には、エージェントの最後の文を渡さないので、何への答えかも書く。
 *
 * @param questions 要点の問い。
 * @param choices 問いと同じ順の選び。
 * @param note 人が書いた補足。
 * @returns 渡す文。答えも補足もなければ空。
 */
export function noteWithAnswers(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
  note: string,
): string {
  const answers = new Map(
    answersToSend(questions, choices).map(
      ({ question, answer }) => [question, answer] as const,
    ),
  );
  const lines = questions.flatMap(({ text }, place) => {
    const answer = answers.get(place);
    return answer === undefined ? [] : [`「${text}」には「${answer}」`];
  });
  return [lines.join("\n"), note.trim()]
    .filter((part) => part !== "")
    .join("\n\n");
}

/** 入力待ちのカードで、エラーを結ぶ欄の名前。欄は、補足だけである。 */
type InputErrorField = "note";

const FIELD_ORDER = ["note"] as const satisfies readonly InputErrorField[];

/** 入力待ちのカードに出すエラー。 */
export type InputFormErrors = SharedFormErrors<InputErrorField>;

/**
 * 状況のタブの入力待ちのカードが見せる止まりを決める。
 *
 * カードを描くかと、作業ログが「カードに同じ文がある」と言えるかが、同じ条件で決まるように、1か所に置く。
 *
 * @param status タスクの状態。
 * @param stop 開いた止まり。なければ null。
 * @returns 入力待ちで、止まりがあるときだけ、その止まり。ほかは null。
 */
export function shownInputRequest<T>(
  status: WorkItemStatus,
  stop: T | null,
): T | null {
  return status === "awaiting_input" ? stop : null;
}

/** 入力を受けて続けた回の、見出しに添える印。修正の回の印(「修正」)と同じ形で出す。 */
export const CONTINUATION_MARK = "入力を受けて続行";

/**
 * 補足の下書きを置く localStorage のキー。タスクごとに分ける。
 *
 * タスクを消して戻すときに、下書きを一緒に取り出せるよう、止まりの ID ではなくタスクの ID で分ける(`itemDraftKeys`)。
 * 下書きが、どの止まりに書いたものかは、保存する値が持つ(`serializeInputNoteDraft`)。
 *
 * @param id タスクの ID。
 * @returns localStorage のキー。
 */
export function inputNoteDraftKey(id: string): string {
  return `work-item-input-note-draft:${id}`;
}

const draftSchema = z.object({ stopId: z.string(), note: z.string() });

// 保存した値を読む。JSON として読めない値と、形が違う値は、読めない値として undefined にする。
function readDraft(saved: string | null) {
  if (saved === null) return undefined;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(saved));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 補足の入力を、保存する文字列にする。
 *
 * 空白だけの入力は、サーバーが補足を持たなければ、保存しない。サーバーが補足を持つときは、空に消したことを、空の下書きとして残す。
 * 残さないと、読み直したときに、消したはずのサーバーの補足が欄に戻ってしまう。
 *
 * @param stopId 補足を書いている止まりの ID。
 * @param note 入力。
 * @param serverNote サーバーが持つ補足。持たなければ null。
 * @returns 保存する文字列。何も保存しないときは null で、保存を消すことを表す。
 */
export function serializeInputNoteDraft(
  stopId: string,
  note: string,
  serverNote: string | null,
): string | null {
  if (!isBlankNote(note)) return JSON.stringify({ stopId, note });
  return serverNote === null ? null : JSON.stringify({ stopId, note: "" });
}

/**
 * 保存した補足の下書きを、入力に戻す関数を作る。
 *
 * 別の止まりに書いた下書きは、今の止まりへの補足ではないので、読まない。
 *
 * @param stopId 今の止まりの ID。
 * @returns localStorage から読んだ値を、入力に戻す関数。読めない値と、別の止まりの下書きは undefined。空に消した下書きは、空の文字列である。
 */
export function parseInputNoteDraft(
  stopId: string,
): (saved: string | null) => string | undefined {
  return (saved) => {
    const draft = readDraft(saved);
    return draft === undefined || draft.stopId !== stopId
      ? undefined
      : draft.note;
  };
}

/**
 * 保存した下書きが、もう使われないか。
 *
 * 待っている止まりがないとき(続きを始めた、やり直した、中止した)と、別の止まりに書いた下書きは、捨てる。読めない値も捨てる。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param stopId 今、入力を待っている止まりの ID。待っていなければ null。
 */
export function isInputNoteDraftStale(
  saved: string | null,
  stopId: string | null,
): boolean {
  if (saved === null) return false;
  const draft = readDraft(saved);
  return draft === undefined || draft.stopId !== stopId;
}

/**
 * 補足の欄の、開いたときの値を決める。下書き、サーバーが持つ補足、空の順に選ぶ。
 *
 * @param draft 下書き。なければ undefined。
 * @param serverNote サーバーが持つ補足。なければ null。
 */
export function initialInputNote(
  draft: string | undefined,
  serverNote: string | null,
): string {
  return draft ?? serverNote ?? "";
}

/**
 * 補足の欄の、開いたときの値を、保存した下書きとサーバーが持つ補足から決める。
 *
 * 今の止まりの下書き、サーバーが持つ補足、空の順に選ぶ(`initialInputNote`)。
 * 別の止まりに書いた下書きは読まない(`parseInputNoteDraft`)。保存が使えないときは、下書きなしとして扱う。
 *
 * @param itemId タスクの ID。下書きのキーを決める。
 * @param stop 今の止まりの ID と、サーバーが持つ補足。
 * @param readSaved localStorage の値を読む関数。キーを渡すと、保存した文字列か、なければ null を返す。保存が使えなければ例外を投げてよい。
 */
export function startingInputNote(
  itemId: string,
  stop: { readonly id: string; readonly note: string | null },
  readSaved: (key: string) => string | null,
): string {
  let saved: string | null;
  try {
    saved = readSaved(inputNoteDraftKey(itemId));
  } catch {
    saved = null;
  }
  return initialInputNote(parseInputNoteDraft(stop.id)(saved), stop.note);
}

/**
 * 補足が、何も書いていないのと同じか。下書きに保存するかを決めるのに使う。
 *
 * @param note 入力。
 * @returns 前後の空白を除いて空なら true。
 */
export function isBlankNote(note: string): boolean {
  return note.trim() === "";
}

/**
 * 答えた後に、フォームの代わりに出す文。
 *
 * 続きがいつ始まるかは書かない。同じ画面の知らせの帯が言うため(`inputQueuedText`)。
 *
 * @param note サーバーが持つ補足。補足なしで続けるときは、null か空白だけ。
 */
export function answeredText(note: string | null): string {
  return note === null || isBlankNote(note)
    ? "補足なしで続けます。"
    : "補足を受け取りました。";
}

/**
 * 続ける操作は受け付けられたが、画面を読み直せなかったときに、ボタンの近くに出すエラー。
 *
 * 「もう一度試してください」とは言わない。もう一度押すと、続ける操作は重ねて通らず、食い違いになるため。
 */
export const CONTINUE_RELOAD_FAILURE_ERRORS: InputFormErrors = {
  ...NO_ERRORS,
  form: "続ける操作は受け付けました。画面を読み直せなかったのでページを開き直してください。",
};

/**
 * 続ける操作の失敗を、画面の扱いにする。
 *
 * - 補足が決まりに合わなければ、欄の下に出す
 * - 今の状態では続けられなかったときと、タスクがないときは、読み直してから、エラーのトーストで知らせる(`notice`)。文は CLI と同じ
 * - 通信やサーバーの失敗は、ボタンの近くに出す。読み直さない。もう一度押せば通りうるため
 *
 * @param failure 続ける操作の結果のうち、失敗のもの。
 * @returns 出すエラーと、トーストの文、読み直すか。
 */
export function continueFailureOf(
  failure: Exclude<ContinueResult, { readonly ok: true }>,
): {
  readonly errors: InputFormErrors;
  readonly notice: string | undefined;
  readonly reload: boolean;
} {
  switch (failure.reason) {
    case "invalid":
      return {
        errors: groupFieldErrors(
          failure.errors,
          FIELD_ORDER,
          describeFieldError,
        ),
        notice: undefined,
        reload: false,
      };
    case "conflict":
      return {
        errors: NO_ERRORS,
        notice: CONTINUE_CONFLICT_TEXTS[failure.conflict],
        reload: true,
      };
    case "not_found":
      return {
        errors: NO_ERRORS,
        notice: CONTINUE_CONFLICT_TEXTS.not_continuable,
        reload: true,
      };
    case "network":
    case "server":
      return {
        errors: {
          ...NO_ERRORS,
          form: connectionFailureMessage(failure.reason),
        },
        notice: undefined,
        reload: false,
      };
  }
}

/**
 * 変更不要で完了にする操作は受け付けられたが、画面を読み直せなかったときに、ボタンの近くに出すエラー。
 *
 * 「もう一度試してください」とは言わない。もう一度押すと、完了にする操作は重ねて通らず、食い違いになるため。
 */
export const COMPLETE_NO_CHANGE_RELOAD_FAILURE_ERRORS: InputFormErrors = {
  ...NO_ERRORS,
  form: "完了にする操作は受け付けました。画面を読み直せなかったのでページを開き直してください。",
};

/**
 * 変更不要で完了にする操作の失敗を、画面の扱いにする。
 *
 * - 今の状態では完了にできなかったとき(作業のフォルダに変更が残っているときを含む)と、タスクがないときは、読み直してから、エラーのトーストで知らせる(`notice`)。文は CLI と同じ
 * - 通信やサーバーの失敗は、ボタンの近くに出す。読み直さない。もう一度押せば通りうるため
 *
 * @param failure 変更不要で完了にする操作の結果のうち、失敗のもの。
 * @returns 出すエラーと、トーストの文、読み直すか。
 */
export function completeNoChangeFailureOf(
  failure: Exclude<CompleteNoChangeResult, { readonly ok: true }>,
): {
  readonly errors: InputFormErrors;
  readonly notice: string | undefined;
  readonly reload: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return {
        errors: NO_ERRORS,
        notice: COMPLETE_NO_CHANGE_CONFLICT_TEXTS[failure.conflict],
        reload: true,
      };
    case "not_found":
      return {
        errors: NO_ERRORS,
        notice: COMPLETE_NO_CHANGE_CONFLICT_TEXTS.not_completable,
        reload: true,
      };
    case "network":
    case "server":
      return {
        errors: {
          ...NO_ERRORS,
          form: connectionFailureMessage(failure.reason),
        },
        notice: undefined,
        reload: false,
      };
  }
}
