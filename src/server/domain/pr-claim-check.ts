import { isOneOf } from "@/server/domain/is-one-of";
import { safeSpan } from "@/server/domain/markdown-code";
import { LIMIT_STOP_REASONS } from "@/server/domain/stage-cap";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";

/**
 * 確かめを、一部または全部、しなかった理由の値。
 *
 * 本文のコマンドの確かめ(規則)の理由:
 * - `log_incomplete`: 同じ作業のフォルダの実行の作業ログに、読めなかった部分がある(大きくて先頭を読めない、起動したのに空)
 * - `error`: 確かめの途中で、想定しない失敗があった
 *
 * 主張の確かめ(判定)の理由:
 * - `empty_body`: 本文が空で、確かめるものがない(記録に何も書かない)
 * - `budget_cap`、`time_cap`、`run_budget`、`run_time`、`run_limit`: 上限に届いた(`LIMIT_STOP_REASONS`)
 * - `usage_limited`: エージェントの利用の上限に達した
 * - `agent_error`: 起動が失敗したか、想定しない失敗があった
 * - `no_answer`: 読める答えが得られなかった
 * - `leak`: 答えの理由に、秘密の値か、この Mac の場所の名前があったか、走査できなかった
 *
 * どちらの確かめにも当たる理由:
 * - `stand_in`: 本文が、ファクトリーが代わりに置いた文で、エージェントの文ではない
 * - `reused_pull_request`: 既にあった PR を使ったので、その本文は、確かめた文ではない(保存しない。記録の文だけに使う)
 * - `unreadable_record`: 保存した結果を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
const CLAIM_CHECK_FAILURE_REASONS = [
  "stand_in",
  "log_incomplete",
  "error",
  "reused_pull_request",
  "unreadable_record",
  "empty_body",
  ...LIMIT_STOP_REASONS,
  "usage_limited",
  "agent_error",
  "no_answer",
  "leak",
] as const;

/**
 * 本文の主張が、記録とどう合わないか。
 *
 * - `contradicted`: 記録が、主張と反対のことを示している
 * - `unsupported`: 記録にあるはずなのに、ない
 */
export const CLAIM_VERDICTS = ["contradicted", "unsupported"] as const;

/** 判定の答えの、件数と文字数の上限。頼む形と、読む形と、頼む文が同じ値を使う。 */
export const CLAIM_JUDGE_LIMITS = {
  claims: 10,
  quote: 200,
  reason: 200,
} as const;

/**
 * 本文の主張の判定の、金額と時間の上限の既定。設定で変えられる(`stage-limits.ts`)。
 *
 * 判定の役割(`claim_check`)の合計に掛かる。実行を再開しても、増やさない。
 * 既定の額までは、実行の残りによらず渡す。既定を超えて上げた分は、PR の文を書かせる分の予備(`PRE_PR_FIX_LIMITS`)を残した額まで狭める。
 */
export const CLAIM_CHECK_LIMITS = {
  /** 金額の上限(米ドル)。 */
  capUsd: 0.5,
  /** 時間の上限(ミリ秒)。3分。 */
  capMs: 3 * 60_000,
} as const;

/** 確かめをしなかった理由。 */
export type ClaimCheckFailureReason =
  (typeof CLAIM_CHECK_FAILURE_REASONS)[number];

/** 本文の主張が、記録とどう合わないか。 */
type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

/** 値が `ClaimCheckFailureReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isClaimCheckFailureReason(
  value: unknown,
): value is ClaimCheckFailureReason {
  return isOneOf(CLAIM_CHECK_FAILURE_REASONS, value);
}

/**
 * 記録と合わない、本文の主張。`quote` は、本文から写した文で、原文のまま持つ。
 *
 * `source` は、主張を挙げた手である。決まった規則(`rule`)か、新しいセッションの判定(`judge`)である。
 * 規則(`rule`)が挙げるのは、記録で裏づけられないコマンドだけで、理由は決まった文である。
 * 判定(`judge`)は、理由の文を持つ。判定のセッションが書いた文なので、書く前に、見えない文字を除いてある。
 */
export type Claim =
  | {
      readonly quote: string;
      readonly verdict: "unsupported";
      readonly source: "rule";
    }
  | {
      readonly quote: string;
      readonly verdict: ClaimVerdict;
      readonly source: "judge";
      readonly reason: string;
    };

/** 判定(`judge`)が挙げた、本文の主張。 */
export type JudgeClaim = Extract<Claim, { readonly source: "judge" }>;

/**
 * 本文の確かめの結果。`examined` は、本文で見つけて、確かめの対象にしたコマンドの数。
 *
 * 確かめは、2つある。本文のコマンドの確かめ(規則)と、主張の確かめ(判定)である。
 * - `complete`: 2つとも行った
 * - `commands_only`: コマンドの確かめだけを行った。`reason` は、判定をしなかった理由
 * - `judge_only`: 判定だけを行った。`reason` は、コマンドの確かめをしなかった理由
 * - `failed`: どちらも行わなかった。`reason` は、その理由。判定をしなかった理由があるときは、それを持つ
 */
export type ClaimCheck =
  | {
      readonly outcome: "complete";
      readonly examined: number;
      readonly claims: readonly Claim[];
    }
  | {
      readonly outcome: "commands_only" | "judge_only";
      readonly examined: number;
      readonly claims: readonly Claim[];
      readonly reason: ClaimCheckFailureReason;
    }
  | {
      readonly outcome: "failed";
      readonly examined: number;
      readonly reason: ClaimCheckFailureReason;
    };

/** 本文が空で、確かめるものがなかった結果。記録に何も書かない。 */
export const NOTHING_TO_CHECK: ClaimCheck = {
  outcome: "commands_only",
  examined: 0,
  claims: [],
  reason: "empty_body",
};

/** 結果が、本文が空で、確かめるものがなかったことを表すか。 */
export function isNothingToCheck(check: ClaimCheck): boolean {
  return check.outcome === "commands_only" && check.reason === "empty_body";
}

/**
 * 結果が持つ、記録と合わない主張。確かめなかった結果(`failed`)は、持たない。
 *
 * @param check 結果。
 */
export function claimsOf(check: ClaimCheck): readonly Claim[] {
  return check.outcome === "failed" ? [] : check.claims;
}

/**
 * 結果に、記録が反対を示す主張(`contradicted`)があるか。記録の見出しの印に使う。
 *
 * @param check 結果。
 */
export function hasContradiction(check: ClaimCheck): boolean {
  return claimsOf(check).some((claim) => claim.verdict === "contradicted");
}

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

/** 判定のセッションが答えた、1件の主張。引用と理由は、エージェントが書いた文で、整える前の値である。 */
export type JudgedClaim = {
  readonly quote: string;
  readonly verdict: ClaimVerdict;
  readonly reason: string;
};

// 1行の文にする。見えない文字を除き、空白の並びを1つの空白にする。
function oneLine(text: string): string {
  return squeezed(stripInvisibleCharacters(text));
}

/**
 * 判定の答えから、記録に載せる主張を選ぶ。
 *
 * 引用が本文に、一字一句、そのまま現れるものだけを残す(空白の並びと、見えない文字は、同じとみなす)。本文にない引用は、捨てる。
 * 引用と理由は、見えない文字を除き、1行にする。整えた後の引用が8文字に満たないもの、理由が空になるもの、同じ引用の重なりは、捨てる。
 * 同じ引用が、2つの印で答えられたときは、記録が反対を示すもの(`contradicted`)を残す。
 *
 * @param answered 判定が答えた主張。
 * @param body 判定に渡した本文。
 * @returns 判定の主張。答えた順。
 */
export function judgedClaims(
  answered: readonly JudgedClaim[],
  body: string,
): readonly JudgeClaim[] {
  const text = oneLine(body);
  const byQuote = new Map<string, JudgeClaim>();
  for (const one of answered) {
    const quote = oneLine(one.quote);
    const reason = oneLine(one.reason);
    if (
      Array.from(quote).length < JUDGED_QUOTE_MIN_LENGTH ||
      reason === "" ||
      !text.includes(quote)
    ) {
      continue;
    }
    const kept = byQuote.get(quote);
    if (kept !== undefined && kept.verdict === "contradicted") continue;
    byQuote.set(quote, {
      quote,
      verdict: one.verdict,
      source: "judge",
      reason,
    });
  }
  return [...byQuote.values()];
}

// 引用 `outer` が、引用 `inner` を含むか。空白の並びは、同じとみなす。
function contains(outer: string, inner: string): boolean {
  return squeezed(outer).includes(squeezed(inner));
}

/** 判定の引用の、長さの下限(正規化した後の文字数)。短い引用は、本文のどこにでも当たり、規則の主張を巻き込むため、捨てる。 */
const JUDGED_QUOTE_MIN_LENGTH = 8;

/**
 * 規則の主張と、判定の主張を、引用の重なりで1件にまとめて並べる。
 *
 * 判定の引用が、規則の引用を含むときだけ、1件にする。規則の引用が、判定の引用を含むだけのときは、重ねない。
 * 判定が記録の反対を示した主張(`contradicted`)があれば、含まれる規則の主張を消して、その主張を残す。
 * 判定が裏づけられないと答えた主張は、含まれる規則の主張がすでにあるので、規則の主張を残す。
 * 並びは、記録が反対を示すもの、裏づけられないもの、の順で、同じ印の中は、規則の主張、判定の主張の順である。
 *
 * @param rule 規則が挙げた主張。
 * @param judged 判定が挙げた主張(`judgedClaims`)。
 * @returns 重ならない主張。
 */
export function mergedClaims(
  rule: readonly Claim[],
  judged: readonly Claim[],
): readonly Claim[] {
  const contradicted = judged.filter(
    (claim) => claim.verdict === "contradicted",
  );
  const keptRule = rule.filter(
    (claim) => !contradicted.some((one) => contains(one.quote, claim.quote)),
  );
  const keptJudged = judged.filter(
    (claim) =>
      claim.verdict === "contradicted" ||
      !keptRule.some((one) => contains(claim.quote, one.quote)),
  );
  return [...keptRule, ...keptJudged].toSorted(
    (a, b) =>
      CLAIM_VERDICTS.indexOf(a.verdict) - CLAIM_VERDICTS.indexOf(b.verdict),
  );
}

// 記録に書く、確かめなかった理由。
const FAILURE_LABELS: Readonly<Record<ClaimCheckFailureReason, string>> = {
  stand_in: "本文が、ファクトリーが代わりに置いた文のため",
  log_incomplete: "作業ログが不完全なため",
  error: "確かめの途中で失敗したため",
  reused_pull_request: "既にあった PR を使い、その本文は確かめた文ではないため",
  unreadable_record: "保存した結果を読めなかったため",
  empty_body: "本文が空のため",
  budget_cap: "判定の金額の上限に達したため",
  time_cap: "判定の時間の上限に達したため",
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の金額か時間の上限に達したため",
  usage_limited: "利用の上限に達したため",
  agent_error: "エージェントの起動が失敗したため",
  no_answer: "読める答えが得られなかったため",
  leak: "答えに、書けない文があったため",
};

// 記録に書く、規則の主張が合わない理由。決まった文で、保存した値は読まない。
const RULE_REASON = "検証の設定にも作業ログにもない";

// 記録に書く、主張の見出し。
const VERDICT_LABELS: Readonly<Record<ClaimVerdict, string>> = {
  contradicted: "記録と合わない",
  unsupported: "記録で裏づけられない",
};

/** 記録に書く引用の長さの上限(文字数)。 */
const QUOTE_MAX_LENGTH = 200;

// 書けない引用の代わりに書く、決まった文。
const HIDDEN_QUOTE = "表示できないコマンド";

// 書けない理由の代わりに書く、決まった文。
const HIDDEN_REASON = "表示できない理由";

// 記録に書く、エージェントの文。`<` と `>` は全角にして、コードの範囲にする。
// 本文の文なので、`</details>` が記録の構造として読まれないよう、`safeSpan` が隠す前に直す。
function spanOf(text: string, hidden: string, max: number): string {
  return safeSpan(
    text.replaceAll("<", "＜").replaceAll(">", "＞"),
    hidden,
    max,
  );
}

/** 記録の節に並べる、主張の行の数の上限。超えた分は、数だけを書く。 */
const SECTION_LINES_MAX = 10;

/** 記録の節に並べる、主張の行の文字数の合計の上限。本文が、GitHub の大きさの上限に近づかないため。 */
const SECTION_CHARS_MAX = 2_000;

// 主張の行。理由は、規則なら決まった文、判定なら、判定が書いた文をコードの範囲にしたもの。
function claimLine(claim: Claim): string {
  const reason =
    claim.source === "rule"
      ? RULE_REASON
      : spanOf(claim.reason, HIDDEN_REASON, CLAIM_JUDGE_LIMITS.reason);
  return `${VERDICT_LABELS[claim.verdict]}: ${spanOf(claim.quote, HIDDEN_QUOTE, QUOTE_MAX_LENGTH)} — ${reason}`;
}

// 主張の行。上限(`SECTION_LINES_MAX` と `SECTION_CHARS_MAX`)を超えた分は、「ほかN件」にする。
function claimLines(claims: readonly Claim[]): readonly string[] {
  const lines: string[] = [];
  let chars = 0;
  for (const claim of claims) {
    const line = claimLine(claim);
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

// 記録の節の行。結果ごとに、行った確かめと、行わなかった確かめを書く。
function sectionLines(check: ClaimCheck): readonly string[] {
  switch (check.outcome) {
    case "failed":
      return [`行っていません（${FAILURE_LABELS[check.reason]}）`];
    case "complete":
      return check.claims.length === 0
        ? ["記録と合わない主張は見つかっていません"]
        : claimLines(check.claims);
    case "commands_only":
      if (check.examined === 0) {
        return [`行っていません（${FAILURE_LABELS[check.reason]}）`];
      }
      return [
        ...(check.claims.length === 0
          ? [
              `本文のコマンド${check.examined}件のうち、記録で裏づけられないものは見つかっていません`,
            ]
          : claimLines(check.claims)),
        `主張の確かめは行っていません（${FAILURE_LABELS[check.reason]}）。確かめたのは、本文のコマンドだけです`,
      ];
    case "judge_only":
      return [
        ...(check.claims.length === 0
          ? ["主張の確かめでは、記録と合わない主張は見つかっていません"]
          : claimLines(check.claims)),
        `本文のコマンドの確かめは行っていません（${FAILURE_LABELS[check.reason]}）`,
      ];
  }
}

/**
 * 本文の確かめの結果を、ファクトリーの記録の節にする。
 *
 * 本文が空で、確かめるものがなかったとき(`isNothingToCheck`)は、何も書かない。
 * 本文の文(引用と、判定の理由)は、コードの範囲にして書く。メンションと HTML と、Issue を閉じる語が、効かないようにするため。
 * 引用の `<` と `>` は、全角にする。長い引用と理由は、200文字で切る。
 * 主張の行は、10行までで、文字数の合計も2,000までである。超えた分は、「ほかN件」と数だけを書く。
 * 行わなかった確かめがあれば、その理由を、主張の行の次に書く。
 *
 * @param check 結果。
 * @param carried 前の push のときの結果を引き継いだものか。
 * @returns 記録に足す文。空の行でつなぐ並び。何も書かないときは空。
 */
export function claimCheckSection(
  check: ClaimCheck,
  carried: boolean,
): readonly string[] {
  if (isNothingToCheck(check)) return [];
  return [
    "#### 本文の主張の確かめ",
    ...(carried ? ["前の push のときの結果"] : []),
    sectionLines(check)
      .map((line) => `- ${line}`)
      .join("\n"),
  ];
}
