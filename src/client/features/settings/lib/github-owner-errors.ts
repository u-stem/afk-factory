import type {
  GithubOwnerFieldError,
  GithubOwnerSaveFailure,
} from "@/client/features/settings/api/github-owners-api";
import {
  connectionFailureMessage,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

// owner の入力欄。
const OWNER_FIELDS = ["name"] as const;

/** owner の入力欄に出すエラー。 */
export type GithubOwnerFormErrors = FormErrors<"name">;

/**
 * owner の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限の値は、サーバーが返した値を使う(決まりの正本を domain の1か所にするため)。
 *
 * @param error 追加か元に戻すの API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeGithubOwnerError(error: GithubOwnerFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "invalid_format":
      return "GitHub のユーザー名か組織名を入力してください。";
    case "already_registered":
      return "この owner は登録済みです。";
    case "limit_reached":
      return `登録できるのは${error.max}件までです。`;
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * owner の登録の失敗を、入力欄に出すエラーにする。
 *
 * @param failure 登録の API の失敗。
 * @returns 欄のエラーなら名前の欄の文を、そうでなければ欄に結べない文を持つエラー。
 */
export function githubOwnerSaveFailureErrors(
  failure: GithubOwnerSaveFailure,
): GithubOwnerFormErrors {
  if (failure.reason === "invalid") {
    return groupFieldErrors(
      failure.errors,
      OWNER_FIELDS,
      describeGithubOwnerError,
    );
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}

/**
 * owner の登録を断られたときに、一覧を読み直すかを決める。
 *
 * 登録済みと上限は、別のタブで登録したなど、画面の一覧が古いことを示す。
 * 読み直すと、その owner の行と、上限の見た目(無効の欄と添え書き)が画面に揃う。
 * 外したものを戻すのに失敗したときと同じ扱いにする(use-remove-github-owner.ts)。
 *
 * @param failure 登録の API の失敗。
 */
export function reloadsOnAddFailure(failure: GithubOwnerSaveFailure): boolean {
  return (
    failure.reason === "invalid" &&
    failure.errors.some(
      (error) =>
        error.code === "already_registered" || error.code === "limit_reached",
    )
  );
}

/**
 * 上限まで登録したときに、入力欄の下に添える文。
 *
 * @param limit サーバーが返した上限。
 * @returns 日本語の文。
 */
export function githubOwnerLimitNote(limit: number): string {
  return `上限の${limit}件に達しました。追加するには、どれかを外してください。`;
}
