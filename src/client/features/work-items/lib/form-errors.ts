import type {
  AddWorkItemWithImagesResult,
  ApiFieldError,
} from "@/client/features/work-items/api/work-items-api";
import type { ImageRefusal } from "@/client/features/work-items/lib/image-file";
import { imageName } from "@/client/features/work-items/lib/work-item-images";
import {
  type ConnectionFailure,
  connectionFailureMessage,
  firstErrorField as firstErrorFieldIn,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { describeFieldError } from "@/shared/field-error-text";

/** エラーを結ぶ欄の名前。 */
export type ErrorField =
  | "title"
  | "kind"
  | "pattern"
  | "productId"
  | "repository"
  | "causedBy"
  | "description"
  | "recording"
  | "startAfter";

// 画面の上から並べた欄。選べる種別は、リポジトリで決まるので、原因のプロダクトとリポジトリを、結果の種別より上に置く。
// 原因のタスクは、種別が不具合のときだけ出る欄で、種別の下に置く。流れ(パターン)は、右の欄の最後に置く。入力の欄を先にし、下の行が情報の一覧を、後にするため。
// 録画と開始日時は、付けない人が多い欄なので、説明の下に置く。
const FIELD_ORDER = [
  "title",
  "productId",
  "repository",
  "kind",
  "causedBy",
  "pattern",
  "description",
  "recording",
  "startAfter",
] as const satisfies readonly ErrorField[];

// 流れの欄の誤りとして出す、API の欄の名前。
const PATTERN_FIELD_ERRORS: readonly string[] = [
  "returnPatternToFactory",
  "patternChosenBy",
];

/** タスクのダイアログに出すエラー。 */
export type FormErrors = SharedFormErrors<ErrorField>;

/**
 * 開始日時を変えたか消した後に、残すエラーを選ぶ。
 *
 * 足す前の確かめは、開始日時のエラーを消さない(`keepUncheckedErrors`)。直した後も古いエラーが残らないよう、変えた時に消す。
 *
 * @param errors 今出しているエラー。
 * @returns 開始日時のエラーを除いたエラー。
 */
export function dropStartAfterError(errors: FormErrors): FormErrors {
  const { startAfter: _dropped, ...fields } = errors.fields;
  return { ...errors, fields };
}

/**
 * 「録画を残す」を入れ替えた後に、残すエラーを選ぶ。変えた時に消す理由は、開始日時(`dropStartAfterError`)と同じである。
 *
 * @param errors 今出しているエラー。
 * @returns 「録画を残す」のエラーを除いたエラー。
 */
export function dropRecordingError(errors: FormErrors): FormErrors {
  const { recording: _dropped, ...fields } = errors.fields;
  return { ...errors, fields };
}

/**
 * 足す前の確かめが通った後に、残すエラーを選ぶ。
 *
 * 確かめに送る本文には、開始日時と「録画を残す」が入らない。確かめが通っても、2つが正しいとは言えないので、そのエラーだけを残す。
 *
 * @param errors 今出しているエラー。
 * @returns 開始日時と「録画を残す」のエラーだけを持つエラー。なければ、エラーのない状態。
 */
export function keepUncheckedErrors(errors: FormErrors): FormErrors {
  const { startAfter, recording } = errors.fields;
  return {
    ...NO_ERRORS,
    fields: {
      ...(startAfter === undefined ? {} : { startAfter }),
      ...(recording === undefined ? {} : { recording }),
    },
  };
}

/**
 * サーバーのエラーを、出す場所ごとに振り分ける。
 *
 * @param errors 追加と更新の API が返したエラー。
 * @returns 欄とフォーム全体ごとの文。同じ場所のエラーは、最初の1件だけを使う。
 */
export function toFormErrors(errors: readonly ApiFieldError[]): FormErrors {
  // 選びを外す変更の誤り(`returnPatternToFactory`と、パターンと一緒に送ったことを表す `patternChosenBy`)は、流れの欄の下に出す。文は、元の誤りから作る。
  const placed = errors.map((error) => ({
    error,
    field: PATTERN_FIELD_ERRORS.includes(error.field) ? "pattern" : error.field,
  }));
  return groupFieldErrors(placed, FIELD_ORDER, ({ error }) =>
    describeFieldError(error),
  );
}

/**
 * 画面の上から見て、最初にエラーのある欄を返す。
 *
 * @param errors 振り分けたエラー。
 * @returns フォーカスを移す欄。エラーのある欄がなければ undefined。
 */
export function firstErrorField(errors: FormErrors): ErrorField | undefined {
  return firstErrorFieldIn(errors, FIELD_ORDER);
}

/** 欄に結べない保存の失敗の理由。 */
type SaveFailureReason = ConnectionFailure | "not_found";

/**
 * 欄に結べない保存の失敗を、保存の操作の近くに出す文にする。
 *
 * @param reason 失敗の理由。`network` は通信の失敗、`server` はサーバーのエラー、`not_found` はタスクがないこと。
 * @returns 保存の操作の近くに出す日本語の文。
 */
export function saveFailureMessage(reason: SaveFailureReason): string {
  return reason === "not_found"
    ? "このタスクは見つかりません。"
    : connectionFailureMessage(reason);
}

/** 保存の失敗。入力が決まりに合わなかったときは、サーバーのエラーを持つ。足す前の確かめの失敗も、同じ形で受ける。 */
export type SaveFailure =
  | { readonly reason: "invalid"; readonly errors: readonly ApiFieldError[] }
  | { readonly reason: SaveFailureReason };

/**
 * 追加の失敗から、画像ごとの誤りを分ける。
 *
 * 画像の誤りは、欄のエラーではなく、画面で断ったときと同じ行に出すため。
 * 画面でも同じ決まりで確かめるので、ふつうは起きない。開いたままの画面が、サーバーより古いときに起きうる。
 *
 * @param failure 追加の API を呼んだ結果のうち、失敗のもの。
 * @param images 送った画像。並びは、送った順。
 * @returns `failure` は、画像の誤りを除いた失敗。`refusals` は、断られた画像の名前と理由。
 */
export function splitImageErrors(
  failure: Extract<AddWorkItemWithImagesResult, { readonly ok: false }>,
  images: readonly { readonly name: string }[],
): {
  readonly failure: SaveFailure;
  readonly refusals: readonly ImageRefusal[];
} {
  if (failure.reason !== "invalid") return { failure, refusals: [] };
  const errors: ApiFieldError[] = [];
  const refusals: ImageRefusal[] = [];
  for (const error of failure.errors) {
    if ("index" in error) {
      const name = images[error.index]?.name ?? imageName(error.index);
      refusals.push({ name, reason: error });
    } else {
      errors.push(error);
    }
  }
  return { failure: { reason: "invalid", errors }, refusals };
}

/**
 * 保存の失敗を、ダイアログに出すエラーにする。
 *
 * @param failure 追加か更新の API を呼んだ結果のうち、失敗のもの。
 * @returns 入力が決まりに合わなければ欄ごとの文を、そうでなければ保存の操作の近くに出す文を持つエラー。
 */
export function saveFailureErrors(failure: SaveFailure): FormErrors {
  return failure.reason === "invalid"
    ? toFormErrors(failure.errors)
    : { ...NO_ERRORS, form: saveFailureMessage(failure.reason) };
}
