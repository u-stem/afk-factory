import type { FieldErrors, WorkItemKind } from "@/cli/client";
import { type ParsedArgs, stringOption } from "@/cli/command";
import type { Context } from "@/cli/context";
import { type CliError, failure, usageError } from "@/cli/errors";
import { KIND_LABELS } from "@/cli/labels";

/** 種別を省いたときの既定。画面の追加のダイアログと同じである。 */
export const DEFAULT_KIND: WorkItemKind = "feature";

// 欄の見出し。画面の入力の欄と同じ言葉である。
const FIELD_LABELS: Readonly<Record<string, string>> = {
  title: "タイトル",
  kind: "種別",
  productId: "プロダクト",
  repository: "リポジトリ",
  description: "説明",
};

/**
 * サーバーが返した入力の誤りの1件を、文にする。画面の欄の下に出す文と同じである。
 *
 * @param error API が 400 で返した誤りの1件。
 */
export function describeFieldError(error: FieldErrors[number]): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "invalid_value":
      switch (error.field) {
        case "productId":
          return "選んだプロダクトは削除されました。選び直してください。";
        case "repository":
          return "このリポジトリは選べません。選び直してください。";
        default:
          return "選択肢から選んでください。";
      }
    case "locked":
      return "進行中、一時停止、確認待ちの間は変えられません。";
    case "out_of_range":
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * サーバーが返した入力の誤りを、終えるための失敗にする。
 *
 * @param errors API が 400 で返した誤り。
 */
export function fieldErrorsFailure(errors: FieldErrors): CliError {
  const lines = errors.map(
    (error) =>
      `${FIELD_LABELS[error.field] ?? error.field}: ${describeFieldError(error)}`,
  );
  return failure("入力に誤りがあります。", lines.join("\n"));
}

/**
 * 種別の指定を読む。API の名前(`bug`)も、画面の名前(`不具合`)も受ける。
 *
 * @param text `--kind` の値。
 * @throws {CliError} 種別にない値(使い方の誤り)。
 */
export function parseKind(text: string): WorkItemKind {
  const wanted = text.trim();
  const found = Object.keys(KIND_LABELS)
    .filter(isKind)
    .find(
      (kind) => kind === wanted.toLowerCase() || KIND_LABELS[kind] === wanted,
    );
  if (found !== undefined) return found;
  const names = Object.entries(KIND_LABELS)
    .map(([kind, label]) => `${kind}（${label}）`)
    .join("、");
  throw usageError(
    `種別を読めません: ${text}`,
    `次のどれかにしてください: ${names}`,
  );
}

function isKind(value: string): value is WorkItemKind {
  return Object.hasOwn(KIND_LABELS, value);
}

/**
 * 説明を読む。`--description` の文か、`--description-file` のファイル(`-` なら標準入力)から読む。
 *
 * @param args 解いた引数。
 * @param context 呼び出しの文脈。
 * @returns 説明。どちらも付いていなければ undefined。
 * @throws {CliError} 両方が付いているとき(使い方の誤り)、ファイルを読めないとき。
 */
export async function readDescription(
  args: ParsedArgs,
  context: Context,
): Promise<string | undefined> {
  const text = stringOption(args, "description");
  const path = stringOption(args, "description-file");
  if (text !== undefined && path !== undefined) {
    throw usageError(
      "--description と --description-file は、どちらか一方だけ付けてください。",
    );
  }
  if (text !== undefined || path === undefined) return text;
  if (path === "-") {
    if (context.io.inIsTty) {
      context.io.err(
        "標準入力から説明を読みます。終えるには Ctrl-D を押してください。\n",
      );
    }
    return context.io.readStdin();
  }
  try {
    return await context.io.readFile(path);
  } catch {
    throw failure(
      `説明のファイルを読めません: ${path}`,
      "パスと読む権限を確かめてください。",
    );
  }
}

/** 応答の本文を持つコマンドが受ける `--json` の定義。 */
export const JSON_OPTION = {
  type: "boolean",
  description: "API の応答を、そのまま JSON で出す",
} as const;
