import { commitClosingReferences } from "@/server/domain/closing-reference";
import { FACTORY_IDENTITY } from "@/server/domain/factory-identity";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";
import type { FieldError, Result } from "@/server/domain/validation";

// コミットの署名の決まりは、ここだけに書く。署名は、ファクトリーが関わったコミットの末尾に付ける文である。

/**
 * 設定 `commitSignature` の既定の値。ファクトリーを共著者とする1行である。
 *
 * 署名は、エージェントのコミット、衝突の解消のマージのコミット、拡張リポジトリのテンプレートのコミットに付く。
 * エージェントのコミットには、設定の `attribution.commit` で足させ、ファクトリーが検証で確かめる。
 */
export const COMMIT_TRAILER = `Co-Authored-By: ${FACTORY_IDENTITY.name} <${FACTORY_IDENTITY.email}>`;

/**
 * 署名を記録する前の実行が、コミットに付けていた行。製品の前の名前である。
 *
 * 名前を変えても、書き換えない。書き換えると、その実行のコミットを、人のコミットと数え違える(`countHumanCommits`)。
 */
export const UNRECORDED_COMMIT_TRAILER =
  "Co-Authored-By: afk-factory <noreply@afk-factory.invalid>";

// 1行の長さの上限。commitlint の `body-max-line-length` と `footer-max-line-length` に合わせて、`.length` で数える。
const MAX_LINE_LENGTH = 100;

// 行数の上限。整えた後の、段落の間の空の行も数える。
const MAX_LINES = 10;

/**
 * 署名だけにある、保存を断る理由。API の 400 の本文に、そのまま載る。
 *
 * 共有の `FieldError` とは分ける。混ぜると、ほかの画面の網羅的な `switch` に、届かないコードの分岐が増えるため。
 * 空の署名は `FieldError` の `required`、文字列でない値は `invalid_value` で断る。
 */
export type CommitSignatureFieldError = { readonly field: string } & (
  | {
      readonly code: "line_too_long";
      /** 1行の長さの上限。この長さも許す。 */
      readonly max: number;
    }
  | {
      readonly code: "too_many_lines";
      /** 行数の上限。この数も許す。 */
      readonly max: number;
    }
  /** タブなどの制御文字か、描いても見えない文字がある。 */
  | { readonly code: "unusable_character" }
  /** Issue を閉じる語に、Issue の参照が続いている。 */
  | { readonly code: "closing_reference" }
  /** `Co-Authored-By` の行が、「名前 <メールアドレス>」の形でない。 */
  | { readonly code: "malformed_co_author" }
);

function unifyLineBreaks(text: string): string {
  return text.replaceAll(/\r\n?/g, "\n");
}

/**
 * 署名を、git がコミットのメッセージを整えた後と同じ形にする。
 *
 * CRLF と CR を `\n` に揃え、行末の空白と前後の空の行を除き、続いた空の行を1つにする。行頭の空白は残す。
 * 先に整えておくのは、git が整えたことだけを理由に、署名の照合が落ちないようにするためである。
 * 2回整えても、同じ値になる。
 *
 * @param text 整える署名。
 */
export function normalizeCommitSignature(text: string): string {
  return unifyLineBreaks(text)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n")
    .replaceAll(/^\n|\n$/g, "");
}

// U+2028 と U+2029 は、`stripInvisibleCharacters` が改行にするので、ここで断る。
// 対になっていないサロゲートは、DB と git が別の文字に置き換えるので、断る。
function hasUnusableCharacter(text: string): boolean {
  return (
    text.includes("\t") ||
    stripInvisibleCharacters(text) !== text ||
    !text.isWellFormed()
  );
}

/**
 * 署名を整えて、保存してよいかを確かめる。
 *
 * 使えない文字は、整える前の文で確かめる。`trimEnd` は、行末のタブや見えない文字も、黙って除くため。
 *
 * @param input 利用者が入力した値。型は問わない。
 * @param field エラーに載せる項目の名前。
 * @returns 決まりに合えば整えた署名を、合わなければ理由をすべて返す。
 */
export function checkCommitSignature(
  input: unknown,
  field: string,
): Result<string, FieldError | CommitSignatureFieldError> {
  if (typeof input !== "string") {
    return { ok: false, errors: [{ field, code: "invalid_value" }] };
  }
  const value = normalizeCommitSignature(input);
  if (value === "") {
    return { ok: false, errors: [{ field, code: "required" }] };
  }
  const errors: CommitSignatureFieldError[] = [];
  const lines = value.split("\n");
  if (hasUnusableCharacter(unifyLineBreaks(input))) {
    errors.push({ field, code: "unusable_character" });
  }
  if (lines.some((line) => line.length > MAX_LINE_LENGTH)) {
    errors.push({ field, code: "line_too_long", max: MAX_LINE_LENGTH });
  }
  if (lines.length > MAX_LINES) {
    errors.push({ field, code: "too_many_lines", max: MAX_LINES });
  }
  // 読む長さの上限を超える文は、上の長さか行数で必ず断るので、`unread` は見ない。
  const closing = commitClosingReferences(
    [{ sha: "", message: value }],
    undefined,
  );
  if (closing.references.length > 0) {
    errors.push({ field, code: "closing_reference" });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

// 共著者の行。鍵の大文字と小文字は、git も GitHub も区別しない。
const CO_AUTHOR_LINE = /^co-authored-by\s*:(.*)$/i;

// 共著者の値の形。「名前 <メールアドレス>」である。
const CO_AUTHOR_VALUE = /^[^<>\s][^<>]*\s<[^<>\s@]+@[^<>\s@]+>$/;

/**
 * 署名に、GitHub が共著者として読めない `Co-Authored-By` の行があるかを答える。
 *
 * 保存するときだけ確かめ、`checkCommitSignature` には入れない。`checkCommitSignature` は、保存済みの設定を読むときも使うため。
 * この決まりの前に保存した署名で、設定を読む操作が止まらないようにする。
 *
 * @param signature 整えた署名。
 */
export function hasMalformedCoAuthor(signature: string): boolean {
  return signature.split("\n").some((line) => {
    const value = CO_AUTHOR_LINE.exec(line.trim())?.[1];
    return value !== undefined && !CO_AUTHOR_VALUE.test(value.trim());
  });
}

// NFC に揃えるのは、macOS の git が、`-m` で受けた文の、濁点が分かれた文字(NFD)を、合成済みの文字に直すため。
// 保存する署名は揃えない。NFC は、一部の漢字の字形を変えるためである。
function filledLines(text: string): string[] {
  return text
    .normalize("NFC")
    .split("\n")
    .filter((line) => line.trim() !== "");
}

/**
 * コミットのメッセージに、署名があるかを答える。
 *
 * 両方から空の行を除き、署名のすべての行が、続けて同じ順で、行の全体として並ぶかを見る。
 * 濁点が分かれた文字と合成済みの文字のように、Unicode が同じとみなす文字の違いは、違いとしない。
 *
 * @param message コミットのメッセージ。末尾の署名を含む。
 * @param signature 整えた署名。空なら、どのメッセージにもないものとする。
 */
export function hasCommitSignature(
  message: string,
  signature: string,
): boolean {
  const wanted = filledLines(signature);
  const lines = filledLines(message);
  return (
    wanted.length > 0 &&
    lines.some((_, start) =>
      wanted.every((line, offset) => lines[start + offset] === line),
    )
  );
}

/**
 * コミットのメッセージに、署名のどれか1つがあるかを答える。比べ方は `hasCommitSignature` と同じである。
 *
 * @param message コミットのメッセージ。末尾の署名を含む。
 * @param signatures 整えた署名の並び。空なら、どのメッセージにもないものとする。
 */
export function hasAnyCommitSignature(
  message: string,
  signatures: readonly string[],
): boolean {
  return signatures.some((signature) => hasCommitSignature(message, signature));
}

/**
 * 実行の記録から、その実行のコミットに付ける署名を決める。
 *
 * @param run 実行の記録。署名を記録する前に足した実行は、`commitSignature` が null か、欄がない。
 * @returns 記録した署名。なければ `UNRECORDED_COMMIT_TRAILER`。
 */
export function commitSignatureOf(run: {
  readonly commitSignature?: string | null | undefined;
}): string {
  return run.commitSignature ?? UNRECORDED_COMMIT_TRAILER;
}

/**
 * 人が PR に足したコミットの数を数える。
 *
 * タスクのどの実行の署名も持たないコミットを、人のコミットとして数える。エージェントのコミットには、その実行の署名が要るため。
 * 親が2つ以上のコミット(GitHub の「ブランチを最新にする」で入るマージ)は数えない。
 *
 * @param commits 着手のコミットより後の、PR のコミット。`parentCount` は親の数。
 * @param signatures タスクのすべての実行の署名(`commitSignatureOf`)。
 * @returns 人のコミットの数。
 */
export function countHumanCommits(
  commits: readonly {
    readonly parentCount: number;
    readonly message: string;
  }[],
  signatures: readonly string[],
): number {
  return commits.filter(
    (commit) =>
      commit.parentCount < 2 &&
      !hasAnyCommitSignature(commit.message, signatures),
  ).length;
}
