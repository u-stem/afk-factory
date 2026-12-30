import type {
  CreateExtensionFailure,
  CreateExtensionFieldError,
} from "@/client/features/products/api/products-api";
import { describeRepositoryError } from "@/client/features/products/lib/product-errors";
import {
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { code, plain, type TextPart } from "@/client/lib/text-parts";

/**
 * テンプレートのファイル。`templates/product-extension/` の直下にあるものと同じで、`tools/templates` のテストが突き合わせる。
 *
 * ダイアログは、作る前に、何を push するかをこの名前で言う。
 */
export const EXTENSION_TEMPLATE_FILES = ["README.md", "settings.json"] as const;

/** プロダクトの名前から、GitHub のリポジトリの名前を作れないときの名前。 */
export const NEUTRAL_REPOSITORY_NAME = "product-extension";

// 作るリポジトリの名前に付ける終わり。
const NAME_SUFFIX = "-extension";

// 名前の元にする長さの上限。GitHub の名前の上限(100文字)に、終わりを足しても収まる長さにする。
const SLUG_MAX_LENGTH = 80;

// 名前の頭と末尾に置かない文字。先頭のハイフンは gh にオプションと読まれ、ドットは隠しフォルダに見えるため。
const EDGE_SEPARATORS = /^[-._]+|[-._]+$/g;

/**
 * 作るリポジトリの名前の初めの値を、プロダクトの名前から作る。
 *
 * 英数字と `.`、`_`、`-` だけを残し、ほかの並びはハイフン1つにして、小文字にする。終わりに `-extension` を足す。
 * 日本語だけの名前など、残る文字がなければ、決まった名前にする。
 * 初めの値は入力欄に入れる提案で、サーバーが決まりを確かめる(`parseExtensionRepositoryName`)。
 *
 * @param productName プロダクトの名前。
 * @returns リポジトリの名前。
 */
export function defaultRepositoryName(productName: string): string {
  const slug = productName
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(EDGE_SEPARATORS, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(EDGE_SEPARATORS, "");
  return slug === "" ? NEUTRAL_REPOSITORY_NAME : `${slug}${NAME_SUFFIX}`;
}

/**
 * 「GitHub に作成」を押すと起きることを、1行ずつの文の片にする。
 *
 * 作る先は、打った名前から読む(`owner/名前` なら owner の下、名前だけなら、利用者のアカウントの下)。
 * 形の決まりはここで確かめない。サーバーが確かめる。
 *
 * @param input 名前の入力欄の文字。
 * @returns 文ごとの片の並び。上から、作る、テンプレートを push する、結ぶ。
 */
export function createPlan(input: string): readonly (readonly TextPart[])[] {
  const trimmed = input.trim();
  const slash = trimmed.indexOf("/");
  const owner = slash > 0 ? trimmed.slice(0, slash) : undefined;
  const name = slash > 0 ? trimmed.slice(slash + 1) : trimmed;
  const lead = owner === undefined ? [] : [code(owner)];
  const where =
    owner === undefined ? "あなたの GitHub アカウントの下に" : " の下に";
  const files = EXTENSION_TEMPLATE_FILES.flatMap((file, index) => [
    ...(index === 0 ? [] : [plain(" と ")]),
    code(file),
  ]);
  return [
    name === ""
      ? [...lead, plain(`${where}非公開のリポジトリを作ります。`)]
      : [
          ...lead,
          plain(`${where}非公開のリポジトリ `),
          code(name),
          plain(" を作ります。"),
        ],
    [...files, plain(" を最初のコミットとして push します。")],
    [plain("作ったリポジトリをこのプロダクトの拡張リポジトリに設定します。")],
  ];
}

/**
 * 名前の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限の値は、サーバーが返した値を使う(決まりの SSOT を domain の1か所にするため)。
 * gh で問い合わせられなかった理由は、リポジトリの欄と同じ文にする(`describeRepositoryError`)。
 *
 * @param error 作る API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeCreateError(error: CreateExtensionFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "invalid_format":
      return "名前だけか「組織/名前」の形で入力してください。";
    case "invalid_owner":
      return "組織の名前に使えない文字があります。英数字とハイフンだけを使えます。";
    case "invalid_name":
      return "名前に使えない文字があります。英数字と . _ - だけを使えます。";
    case "name_taken":
      return "同じ名前のリポジトリがすでにあります。";
    case "owner_denied":
      return "この組織かユーザーには作れません。名前と、作成する権限を確認してください。";
    case "rejected":
      return "GitHub が作成を受け付けませんでした。名前と権限を確認してください。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
    default:
      return describeRepositoryError({ field: "repository", code: error.code });
  }
}

/** 作ったかどうか分からないときの文。通信の失敗、サーバーのエラー、gh が答えなかったときに使う。 */
export const UNKNOWN_RESULT_MESSAGE =
  "作成できたか分かりません。GitHub でリポジトリを確認してからもう一度試してください。";

/** 同梱のテンプレートを読めないときの文。何も作っていない。 */
export const TEMPLATE_UNREADABLE_MESSAGE =
  "テンプレートを読めないので何も作っていません。ファクトリーのファイルがそろっていないようです。";

/**
 * 利用者の git の名前かメールアドレスが、ないか、使えない形のときの文。何も作っていない。
 *
 * テンプレートのコミットの作者にするので、作る前に確かめる。
 */
export const GIT_IDENTITY_UNUSABLE_MESSAGE =
  "git の名前とメールアドレス（user.name と user.email）が設定されていないか、使えない形なので何も作っていません。git config --global で設定してからもう一度試してください。";

/**
 * 作る API が 503 で返した `code` を、失敗の理由にする。
 *
 * 知っている `code` は、それぞれの理由にする。知らない `code` は、サーバーの失敗にする。
 *
 * @param code 503 の本文の `code`。
 * @returns 失敗の理由。
 */
export function reasonOfServerCode(
  code: string,
): "template_unreadable" | "git_identity_unusable" | "server" {
  if (code === "template_unreadable") return "template_unreadable";
  if (code === "git_identity_unusable") return "git_identity_unusable";
  return "server";
}

/** 新しい作業の開始を止めている(更新の準備)ときの文。何も作っていない。 */
export const FACTORY_HELD_MESSAGE =
  "更新の準備のため、今はリポジトリを作れません。何も作っていません。しばらくしてからもう一度試してください。";

/** 別の画面で、もう拡張リポジトリを結んでいたときの文。何も作っていない。 */
export const OCCUPIED_MESSAGE =
  "別の画面で拡張リポジトリを設定したので、何も作りませんでした。";

// 名前の欄のフォームに出すエラー。
type CreateFormErrors = FormErrors<"name">;

const NAME_FIELDS = ["name"] as const;

/**
 * 作れなかった失敗のうち、ダイアログの中に出すものを、欄のエラーにする。
 *
 * 名前の欄の理由は、欄の下に出す。欄に結べないもの(上限、作ったかどうか分からない)は、保存の操作の近くに出す。
 * プロダクトがないこと、もう結んでいること、作ったが結べなかったことは、ダイアログの外で扱うので、受けない。
 *
 * @param failure 作る API の失敗。
 * @returns 欄のエラー。
 */
export function createFailureErrors(
  failure: Extract<
    CreateExtensionFailure,
    {
      readonly reason:
        | "invalid"
        | "unavailable"
        | "rate_limited"
        | "unconfirmed"
        | "template_unreadable"
        | "git_identity_unusable"
        | "factory_held"
        | "network"
        | "server";
    }
  >,
): CreateFormErrors {
  if (failure.reason === "invalid" || failure.reason === "unavailable") {
    return groupFieldErrors(failure.errors, NAME_FIELDS, describeCreateError);
  }
  if (failure.reason === "rate_limited") {
    return {
      ...NO_ERRORS,
      form: `1時間に作れるリポジトリは${failure.limit}個までです。何も作っていません。しばらくしてからもう一度試してください。`,
    };
  }
  if (failure.reason === "template_unreadable") {
    return { ...NO_ERRORS, form: TEMPLATE_UNREADABLE_MESSAGE };
  }
  if (failure.reason === "git_identity_unusable") {
    return { ...NO_ERRORS, form: GIT_IDENTITY_UNUSABLE_MESSAGE };
  }
  if (failure.reason === "factory_held") {
    return { ...NO_ERRORS, form: FACTORY_HELD_MESSAGE };
  }
  return { ...NO_ERRORS, form: UNKNOWN_RESULT_MESSAGE };
}

/**
 * 作って結んだことを知らせる、1文のトーストの文。
 *
 * テンプレートを push できなかったときは、そのことを同じ文で言う。設定の画面の行が、コミットがないことを案内する。
 *
 * @param fullName 作ったリポジトリの `owner/name`。
 * @param templatePushed テンプレートを push できたか。
 */
export function createdMessage(
  fullName: string,
  templatePushed: boolean,
): string {
  return templatePushed
    ? `「${fullName}」を作って拡張リポジトリに設定しました。`
    : `「${fullName}」を作って設定しましたが、テンプレートを push できませんでした。`;
}

/**
 * 作ったが結べなかったことを知らせる、トーストの文。GitHub にリポジトリが残っていることを言う。
 *
 * @param fullName 作ったリポジトリの `owner/name`。
 */
export function notLinkedToast(fullName: string): string {
  return `「${fullName}」を GitHub に作りましたが、拡張リポジトリに設定できませんでした。`;
}

/**
 * 作ったが結べなかったことを、拡張リポジトリの欄の下に出す文。結ぶ方法を添える。
 *
 * @param fullName 作ったリポジトリの `owner/name`。
 * @param templatePushed テンプレートを push できたか。
 */
export function notLinkedNotice(
  fullName: string,
  templatePushed: boolean,
): string {
  // 結べなかった理由は、別のリポジトリを先に結んだ、権限の確かめに通らない、などである。選び直しても通らないことがあるので、そのときの手立ても言う。
  const how =
    "欄の一覧を再読み込みして選ぶと設定できます。それでも設定できないときは GitHub で確認してください。不要なら GitHub で削除できます。";
  return templatePushed
    ? `「${fullName}」を GitHub に作りましたが、拡張リポジトリに設定できませんでした。${how}`
    : `「${fullName}」を GitHub に作りましたが、テンプレートを push できず、拡張リポジトリにも設定できませんでした。${how}`;
}
