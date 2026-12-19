import { isOneOf } from "@/server/domain/is-one-of";
import { safeSpan } from "@/server/domain/markdown-code";

/**
 * 確かめなかった理由の値。
 *
 * - `stand_in`: 本文が、ファクトリーが代わりに置いた文で、エージェントの文ではない
 * - `log_incomplete`: 同じ作業のフォルダの実行の作業ログに、読めなかった部分がある(大きくて先頭を読めない、起動したのに空)
 * - `error`: 確かめの途中で、想定しない失敗があった
 * - `reused_pull_request`: 既にあった PR を使ったので、その本文は、確かめた文ではない(保存しない。記録の文だけに使う)
 * - `unreadable_record`: 保存した結果を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
const CLAIM_CHECK_FAILURE_REASONS = [
  "stand_in",
  "log_incomplete",
  "error",
  "reused_pull_request",
  "unreadable_record",
] as const;

/** 本文の主張が、記録とどう合わないか。裏づけられない(`unsupported`)は、記録にあるはずなのに、ないことである。 */
export const CLAIM_VERDICTS = ["unsupported"] as const;

/** 主張を挙げた手。決まった規則(`rule`)。 */
export const CLAIM_SOURCES = ["rule"] as const;

/** 本文の確かめをしなかった理由。 */
export type ClaimCheckFailureReason =
  (typeof CLAIM_CHECK_FAILURE_REASONS)[number];

/** 本文の主張が、記録とどう合わないか。 */
type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

/** 主張を挙げた手。 */
type ClaimSource = (typeof CLAIM_SOURCES)[number];

/** 値が `ClaimCheckFailureReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isClaimCheckFailureReason(
  value: unknown,
): value is ClaimCheckFailureReason {
  return isOneOf(CLAIM_CHECK_FAILURE_REASONS, value);
}

/** 記録で裏づけられない、本文の主張。`quote` は、本文から写した文で、原文のまま持つ。 */
export type Claim = {
  readonly quote: string;
  readonly verdict: ClaimVerdict;
  readonly source: ClaimSource;
};

/**
 * 本文の確かめの結果。`examined` は、本文で見つけて、確かめの対象にしたコマンドの数。
 *
 * 確かめなかったとき(`failed`)も、見つけた数を持つ。`examined` が 0 のときは、確かめるものがなかったので、記録に何も書かない。
 */
export type ClaimCheck =
  | {
      readonly outcome: "checked";
      readonly examined: number;
      readonly claims: readonly Claim[];
    }
  | {
      readonly outcome: "failed";
      readonly examined: number;
      readonly reason: ClaimCheckFailureReason;
    };

/** 本文に、確かめるものがなかった結果。コマンドを1つも書いていない本文である。 */
export const NOTHING_TO_CHECK: ClaimCheck = {
  outcome: "checked",
  examined: 0,
  claims: [],
};

/**
 * 本文の確かめを、確かめなかったことにする。見つけたコマンドの数は、そのままにする。
 *
 * @param check 元の結果。
 * @param reason 確かめなかった理由。
 */
export function notChecked(
  check: ClaimCheck,
  reason: ClaimCheckFailureReason,
): ClaimCheck {
  return { outcome: "failed", examined: check.examined, reason };
}

// 空白の並びを1つの空白にする。本文の改行と、字下げの違いを、同じとみなすため。
function squeezed(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

/**
 * 前の結果を、今の本文に引き継ぐ。
 *
 * 引き継ぐのは、引用が今の本文に残る主張だけである。本文が書き換わって、引用が消えた主張は、今の本文の主張ではない。
 * 確かめなかった結果は、そのまま引き継ぐ。空白の並びは、同じとみなして比べる。
 *
 * @param check 前の push のときの結果。
 * @param body 今の PR の本文。
 */
export function carriedOver(check: ClaimCheck, body: string): ClaimCheck {
  if (check.outcome === "failed") return check;
  const text = squeezed(body);
  return {
    ...check,
    claims: check.claims.filter((claim) =>
      text.includes(squeezed(claim.quote)),
    ),
  };
}

// 記録に書く、確かめなかった理由。
const FAILURE_LABELS: Readonly<Record<ClaimCheckFailureReason, string>> = {
  stand_in: "本文が、ファクトリーが代わりに置いた文のため",
  log_incomplete: "作業ログが不完全なため",
  error: "確かめの途中で失敗したため",
  reused_pull_request: "既にあった PR を使い、その本文は確かめた文ではないため",
  unreadable_record: "保存した結果を読めなかったため",
};

// 記録に書く、主張が合わない理由。決まった文で、保存した値は読まない。
const CLAIM_REASONS: Readonly<Record<ClaimSource, string>> = {
  rule: "検証の設定にも作業ログにもない",
};

// 記録に書く、主張の見出し。
const VERDICT_LABELS: Readonly<Record<ClaimVerdict, string>> = {
  unsupported: "記録で裏づけられない",
};

/** 記録に書くコマンドの長さの上限(文字数)。 */
const QUOTE_MAX_LENGTH = 200;

// 書けない引用の代わりに書く、決まった文。
const HIDDEN_QUOTE = "表示できないコマンド";

// 記録に書く引用。`<` と `>` は全角にして、コードの範囲にする。
// 本文の文なので、`</details>` が記録の構造として読まれないよう、`safeSpan` が隠す前に直す。
function quoted(quote: string): string {
  return safeSpan(
    quote.replaceAll("<", "＜").replaceAll(">", "＞"),
    HIDDEN_QUOTE,
    QUOTE_MAX_LENGTH,
  );
}

/** 記録の節に並べる、主張の行の数の上限。超えた分は、数だけを書く。 */
const SECTION_LINES_MAX = 10;

/** 記録の節に並べる、主張の行の文字数の合計の上限。本文が、GitHub の大きさの上限に近づかないため。 */
const SECTION_CHARS_MAX = 2_000;

// 主張の行。上限(`SECTION_LINES_MAX` と `SECTION_CHARS_MAX`)を超えた分は、「ほかN件」にする。
function claimLines(claims: readonly Claim[]): readonly string[] {
  const lines: string[] = [];
  let chars = 0;
  for (const claim of claims) {
    const line = `${VERDICT_LABELS[claim.verdict]}: ${quoted(claim.quote)} — ${CLAIM_REASONS[claim.source]}`;
    if (
      lines.length >= SECTION_LINES_MAX ||
      chars + line.length > SECTION_CHARS_MAX
    ) {
      break;
    }
    lines.push(line);
    chars += line.length;
  }
  const omitted = claims.length - lines.length;
  return omitted > 0 ? [...lines, `ほか${omitted}件`] : lines;
}

/**
 * 本文の確かめの結果を、ファクトリーの記録の節にする。
 *
 * 見つけたコマンドがないとき(`examined` が 0)は、何も書かない。
 * 本文のコマンドは、コードの範囲にして書く。メンションと HTML と、Issue を閉じる語が、効かないようにするため。
 * 保存した値のうち、読むのは引用だけである。理由の文は、決まった文を書く。
 * 主張の行は、10行までで、文字数の合計も2,000までである。超えた分は、「ほかN件」と数だけを書く。
 *
 * @param check 結果。
 * @param carried 前の push のときの結果を引き継いだものか。
 * @returns 記録に足す文。空の行でつなぐ並び。何も書かないときは空。
 */
export function claimCheckSection(
  check: ClaimCheck,
  carried: boolean,
): readonly string[] {
  if (check.examined === 0) return [];
  const lines =
    check.outcome === "failed"
      ? [`行っていません（${FAILURE_LABELS[check.reason]}）`]
      : check.claims.length === 0
        ? [
            `本文のコマンド${check.examined}件のうち、記録で裏づけられないものは見つかっていません`,
          ]
        : claimLines(check.claims);
  return [
    "#### 本文のコマンドの確かめ",
    ...(carried ? ["前の push のときの結果"] : []),
    lines.map((line) => `- ${line}`).join("\n"),
  ];
}
