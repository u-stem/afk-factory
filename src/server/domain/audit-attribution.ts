import {
  AUDIT_FIX_TARGET_FACTORY,
  AUDIT_FIX_TARGET_PRODUCT,
  AUDIT_SEVERITY_MARKS,
  AUDIT_STAGE_NOT_APPLICABLE,
} from "@/server/domain/audit-verdict";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  isReviewAspect,
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import {
  stripHiddenHtml,
  stripInvisibleCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";

/**
 * 監査の指摘が答える、「防げた段」の語の一覧。ファクトリーのどの段が、その問題を防げたかを表す。
 *
 * 監査の頼みの文は、この一覧から作る。指摘の本文には、この中の1語を書かせる。
 * 語は、後から数えるときの鍵なので、並べ替えても書き換えても、数え方が変わる。
 * 呼び名は、文書の用語に合わせる(`docs/factory/pipeline.md` と `docs/glossary.md`)。
 * 「登録の前の確かめ」は、タスクを足す前の確かめ、「設計」は、設計から始めるパターンの設計、「検証」は、実行の検証、「修正の実行」は、確認待ちの PR を直す実行である。
 */
export const AUDIT_PREVENTABLE_STAGES = [
  "登録の前の確かめ",
  "設計",
  "実装",
  "検証",
  "レビュー",
  "修正の実行",
  "PR の本文",
  "人の確認",
  AUDIT_STAGE_NOT_APPLICABLE,
] as const;

/** 監査の指摘が答える、「直す所」の語の一覧。監査の頼みの文は、この一覧から作る。 */
export const AUDIT_FIX_TARGETS = [
  AUDIT_FIX_TARGET_FACTORY,
  AUDIT_FIX_TARGET_PRODUCT,
  "両方",
] as const;

/** 指摘の本文の先頭に書かせる、「防げた段」の行の見出し。 */
export const AUDIT_STAGE_LINE_LABEL = "防げた段";

/** 指摘の本文の先頭に書かせる、「直す所」の行の見出し。 */
export const AUDIT_TARGET_LINE_LABEL = "直す所";

/** 指摘の本文の先頭に書かせる、「提案」の行の見出し。ファクトリーの直し方を、既存の案の番号か、新しい案で答えさせる。 */
export const AUDIT_PROPOSAL_LINE_LABEL = "提案";

// 「提案」の行の、前の見出し。この見出しで書いた監査の報告が残っているので、読むときだけ、同じ行として受ける。
// 消してよい条件: この見出しの報告が、どのファクトリーの DB にも残っていないことを確かめたとき。
const OLD_PROPOSAL_LINE_LABEL = "改善案";

// 指摘の本文の4行目に書かせる、「観点」の行の見出し。どの立場のレビューなら、その問題に気づけたかを、観点の ID で答えさせる。
const AUDIT_ASPECT_LINE_LABEL = "観点";

/** 「提案」の行で、新しい案を書くときの先頭の語。`新規: <題>` の形で書かせる。 */
export const AUDIT_PROPOSAL_NEW_WORD = "新規";

/** 「提案」の行で、ファクトリーの直し方がないときの語。直す所が「プロダクトのコード」だけのときに書かせる。「観点」の行でも、どれにも当たらないときに書かせる。 */
export const AUDIT_PROPOSAL_NONE_WORD = "なし";

/** 提案の題の長さの上限(コードポイントの数)。 */
export const AUDIT_PROPOSAL_TITLE_MAX = 40;

/** 1つの監査が作れる、新しい案の数の上限。超えた分の指摘は、読めないものとして数える。案の一覧を、同じ題の連投などで埋められないようにするため。 */
export const AUDIT_NEW_PROPOSALS_MAX = 3;

/** 監査の指摘の、重さ。重い順。指摘の見出しの先頭の印(`AUDIT_SEVERITY_MARKS`)と、同じ並びで対応する。 */
export const AUDIT_SEVERITIES = ["critical", "moderate", "minor"] as const;

/** 監査の指摘の重さ。 */
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

/** 監査の指摘が答える、「防げた段」の語。 */
export type AuditPreventableStage = (typeof AUDIT_PREVENTABLE_STAGES)[number];

/** 監査の指摘が答える、「観点」の値。`none` は、どの観点にも当たらないという答えである。 */
export type AuditFindingAspect = ReviewAspect | "none";

/** 監査の指摘が答える、「直す所」の語。 */
export type AuditFixTarget = (typeof AUDIT_FIX_TARGETS)[number];

// 段ごとの意味。エージェントが、語を選ぶ手がかりにする。
const STAGE_MEANINGS: Readonly<
  Record<(typeof AUDIT_PREVENTABLE_STAGES)[number], string>
> = {
  登録の前の確かめ: "頼みが曖昧か足りず、着手の前に確かめていれば防げた",
  設計: "設計の段で決めていれば防げた",
  実装: "実装が、頼みどおりに作れていれば防げた",
  検証: "テストや検査が落としていれば防げた",
  // 理由: 「誤った指摘を出さないか」がないと、誤った指摘を直した例に合う段がなく、答えがばらつくか、「該当なし」になって人の確認待ちに残るため。
  // 消してよい条件: 監査の頼み(`mergedAuditText`)から、誤った指摘を直した例を挙げさせる文を消したとき。
  レビュー:
    "レビューが見つけるか、誤った指摘を出さないか、見送った指摘を直していれば防げた",
  修正の実行: "指摘を渡した後の修正が、直し損ねたか、新しい問題を足した",
  "PR の本文": "PR の本文が、実際の変更を正しく説明していれば防げた",
  人の確認: "人の確認で気づけた",
  該当なし: "ファクトリーのどの段も、防げなかった",
};

// 重さごとの意味。起きたときの害で分ける。
const SEVERITY_MEANINGS: Readonly<Record<AuditSeverity, string>> = {
  critical:
    "データや秘密の値を失うか漏らす。または、作業が止まり、避けられない",
  moderate: "使う人の操作か結果が間違う。または、問題に気づけない",
  minor: "使う人の結果は変わらない(文書、テストの抜け、見た目の小さなずれ)",
};

// 直す所ごとの意味。
const TARGET_MEANINGS: Readonly<
  Record<(typeof AUDIT_FIX_TARGETS)[number], string>
> = {
  ファクトリーの仕組み:
    "プロンプト、段の作り、決まり、検査など、ファクトリーの側を直す",
  プロダクトのコード: "見直した PR が変えたコードを直す",
  両方: "ファクトリーの側と、プロダクトのコードの両方を直す",
};

// 観点ごとの、当たる問題。エージェントが、観点を選ぶ手がかりにする。
const ASPECT_PROBLEMS: Readonly<Record<ReviewAspect, string>> = {
  acceptance: "頼みと条件を、境界や失敗の場合まで満たさない",
  impact: "ほかの場所、状態、場合が壊れたか、直し漏れた",
  design: "設計と違うか、設計の前提が外れた",
  ui: "見た目、操作、出力の文で、使う人が困る",
  security: "入力、権限、秘密の値を悪用できる",
  migration: "今あるデータか前の版に当てると、失敗する",
  interface: "入出力の形が変わり、つなぐ相手が壊れる",
  operation: "量が増えると持たないか、止まっても気づけない",
};

/**
 * 指摘の見出しに、重さと、起きることを書かせる、監査の頼みの文を作る。
 *
 * 重さの印と意味は、ここと、後から読む側(`readSeverity`)の唯一の元である。
 *
 * @returns 頼みの文の行。
 */
export function headingInstructions(): string[] {
  return [
    "指摘の見出しは、先頭に重さを書き、続けて、どんなときに何が起きるかを1文で書いてください。",
    // 理由: 意味を渡さないと、重さがその都度の感覚で決まり、文書の誤りと、使う人が困る不具合が、同じ「中」になるため。
    // 消してよい条件: この意味を外した監査の指摘30件で、「中」がどれも、使う人の結果が間違うか、問題に気づけないものだったとき。
    "重さは、直す手間でなく、起きたときの害で選びます。",
    ...AUDIT_SEVERITIES.map(
      (severity, index) =>
        `- \`${AUDIT_SEVERITY_MARKS[index]}\`: ${SEVERITY_MEANINGS[severity]}`,
    ),
  ];
}

/**
 * 指摘ごとの、「防げた段」と「直す所」と「提案」と「観点」を答えさせる、監査の頼みの文を作る。
 *
 * 指摘の本文の先頭に、決まった4行を書かせる。語は、一覧(`AUDIT_PREVENTABLE_STAGES`、`AUDIT_FIX_TARGETS`)から1つ選ばせる。
 * 「提案」は、背景の「いまある提案」の番号か、新しい案か、なしを答えさせる。一覧は、監査ごとに作る(`mergedAuditText`)。
 * 一覧と書き方が、頼みの文と、後から数える側(`readAuditFindings`)の、唯一の元である。
 *
 * @returns 頼みの文の行。
 */
export function attributionInstructions(): string[] {
  return [
    "指摘の本文の先頭に、次の4行を、この形のまま書いてください。",
    "",
    `${AUDIT_STAGE_LINE_LABEL}: <語を1つ>`,
    `${AUDIT_TARGET_LINE_LABEL}: <語を1つ>`,
    `${AUDIT_PROPOSAL_LINE_LABEL}: <次の3つの形のどれか>`,
    `${AUDIT_ASPECT_LINE_LABEL}: <語を1つ>`,
    "",
    `「${AUDIT_STAGE_LINE_LABEL}」は、ファクトリー(PR を作り、レビューし、直す仕組み)の、どの段が、この問題を防げたかです。次の語から1つ選んでください。`,
    "",
    ...AUDIT_PREVENTABLE_STAGES.map(
      (stage) => `- ${stage}: ${STAGE_MEANINGS[stage]}`,
    ),
    "",
    `「${AUDIT_TARGET_LINE_LABEL}」は、この問題を直すために、何を直すかです。次の語から1つ選んでください。`,
    "",
    ...AUDIT_FIX_TARGETS.map(
      (target) => `- ${target}: ${TARGET_MEANINGS[target]}`,
    ),
    "",
    `「${AUDIT_PROPOSAL_LINE_LABEL}」は、この問題を防ぐための、ファクトリーの直し方です。同じ直し方が何回の監査で挙がったかを、数えます。次の3つの形のどれかで書いてください。`,
    "",
    "同じ問題を直す案が、背景の「いまある提案」にあるときは、その番号を書きます。",
    `${AUDIT_PROPOSAL_LINE_LABEL}: #3`,
    `同じ問題を直す案が、まだないときは、「${AUDIT_PROPOSAL_NEW_WORD}」に続けて、ファクトリーの直し方を1行で、${AUDIT_PROPOSAL_TITLE_MAX}字まで書きます。`,
    `${AUDIT_PROPOSAL_LINE_LABEL}: ${AUDIT_PROPOSAL_NEW_WORD}: レビューの担当に差分を渡す`,
    `直す所が「プロダクトのコード」だけのときは、「${AUDIT_PROPOSAL_NONE_WORD}」と書きます。`,
    `${AUDIT_PROPOSAL_LINE_LABEL}: ${AUDIT_PROPOSAL_NONE_WORD}`,
    "",
    `「${AUDIT_PROPOSAL_NEW_WORD}」は、1つの監査で${AUDIT_NEW_PROPOSALS_MAX}件までです。超えた指摘の提案は、数えません。`,
    "似ているだけで、直し方が違うときは、既存の番号を選ばず、新規にしてください。",
    // 理由: 書かないと、「…を全て検索させる」のような題になり、誰にさせるのかも、起きた問題なのか直し方なのかも、題だけでは分からないため。
    // 消してよい条件: この行を外した監査の新しい題10件が、どれも、誰に何をさせるか、仕組みのどこを変えるかを言うことを確かめたとき。
    "新規の題には、誰(レビューの担当など)に何をさせるか、仕組みのどこを変えるかを、ほかの PR にも通じるように書いてください。起きた問題と、この PR やファイルの名前は、書かないでください。",
    "",
    // 理由: 書かないと、どの観点の見落としが残っているかを数えられず、似た案が別の題で増えるため。
    // 消してよい条件: 観点ごとの数を出すのと、提案を観点ごとに並べるのを、どちらもやめたとき。
    `「${AUDIT_ASPECT_LINE_LABEL}」は、どの立場で読むレビューなら、この問題に気づけたかです。次の語から1つ選んでください。2つ以上に当たるときは、害が起きる側です。`,
    "",
    ...REVIEW_ASPECTS.map(
      (aspect) => `- ${aspect}: ${ASPECT_PROBLEMS[aspect]}`,
    ),
    `- ${AUDIT_PROPOSAL_NONE_WORD}: どれにも当たらない(PR の本文の誤りなど)`,
    "",
    "語は、ここに書いたとおりに、書き換えずに書いてください。複数を選ばないでください。",
    "「問題なし」のときは、指摘がないので、この4行は要りません。",
    "",
    // 理由: 書かないと、根拠のコードの話から始まり、直すかを決める人が、何に困るのかを読み取れないため。
    // 消してよい条件: 不具合の画面が、指摘の本文の最初の段落を、先に見せなくなったとき。
    "4行の次の段落には、どんなときに誰が何に困るかを、コードの名前を使わずに、1文か2文で書いてください。",
    "根拠と、直し方は、その後の段落に書いてください。",
  ];
}

/**
 * 指摘の見出しの先頭の印から、重さを読む。
 *
 * @param title 指摘の見出し。先頭の空白は読み飛ばす。
 * @returns 重さ。印がなければ undefined。
 */
export function readSeverity(title: string): AuditSeverity | undefined {
  const head = stripInvisibleCharacters(title).trimStart();
  const index = AUDIT_SEVERITY_MARKS.findIndex((mark) => head.startsWith(mark));
  return AUDIT_SEVERITIES[index];
}

// 題を1回整える。
function tidyOnce(text: string): string {
  const visible = stripHiddenHtml(stripInvisibleCharacters(text)).text;
  const line = visible.replace(/\s+/gu, " ").trim();
  return truncateText(line, AUDIT_PROPOSAL_TITLE_MAX, "start").text.trim();
}

/**
 * 提案の題を、保存してよい形に整える。
 *
 * 見えない文字と、描画されない HTML を除き、空白と改行を空白1つにする。長ければ、先頭の `AUDIT_PROPOSAL_TITLE_MAX` 字を残す。
 * 変わらなくなるまで、繰り返す。除いた後に、残った文字が、新しい構文(`<!<!-- -->-- x -->` が `<!-- x -->` になるなど)や、見えない文字を作ることがあるため。
 * 保存するときと、頼みの文に載せるときの、どちらも通す。何回通しても、同じ題になる。
 *
 * @param text エージェントが書いた題。
 * @returns 整えた題。空になれば undefined。
 */
export function normalizeProposalTitle(text: string): string | undefined {
  let previous = text;
  let current = tidyOnce(text);
  while (current !== previous) {
    previous = current;
    current = tidyOnce(current);
  }
  return current === "" ? undefined : current;
}

/**
 * 題を、同じ題かを比べるための鍵にする。
 *
 * NFKC に畳み、小文字にする。保存する題は、整えた原文のままで、鍵は比べるときにだけ使う。
 * 全角と半角、大文字と小文字だけが違う題を、同じ案に寄せるため。
 *
 * @param title 整えた題(`normalizeProposalTitle`)。
 */
export function proposalTitleKey(title: string): string {
  return title.normalize("NFKC").toLowerCase();
}

/** 指摘が選んだ、提案。`existing` は既存の案の番号、`new` は新しい案の題(整えてある)。 */
type AuditSightingProposal =
  | { readonly kind: "existing"; readonly number: number }
  | { readonly kind: "new"; readonly title: string };

/** 指摘1件から読んだ、数える値。`index` は、報告の指摘の並びの中の位置(0 から)。 */
export type AuditSighting = {
  readonly index: number;
  readonly severity: AuditSeverity;
  readonly stage: AuditPreventableStage;
  readonly target: AuditFixTarget;
  readonly proposal: AuditSightingProposal;
  /** 気づけた観点。行がないか、「なし」か、決まった語でなければ null。 */
  readonly aspect: ReviewAspect | null;
  /**
   * 先頭の行の読み方に、疑わしい所があるとき true。ないときは、キーを持たない。
   * 先頭の行より後に3つの見出しの語で始まる行があるか、案の番号の後ろに文が続く。
   * 台帳への記録は変えない。人に回すかを決める判定(`isRecordedAudit`)だけが使う。
   */
  readonly doubtful?: true;
};

// 先頭の行の見出しと、その値。見出しは、全角と半角のコロンのどちらでも受ける。
function splitLabeled(
  line: string,
): { readonly label: string; readonly value: string } | undefined {
  const colon = line.search(/[:：]/u);
  if (colon < 0) return undefined;
  const label = line.slice(0, colon).trim();
  return {
    label:
      label === OLD_PROPOSAL_LINE_LABEL ? AUDIT_PROPOSAL_LINE_LABEL : label,
    value: line.slice(colon + 1).trim(),
  };
}

// 必ず要る3つの見出しの語。先頭の行より後に、この語とコロンで始まる行があれば、別の答えが書かれている。「観点」は、人に回すかの判定に関わらないので、含めない。
const HEAD_LABELS = [
  AUDIT_STAGE_LINE_LABEL,
  AUDIT_TARGET_LINE_LABEL,
  AUDIT_PROPOSAL_LINE_LABEL,
] as const;

// 番号と「なし」の後ろに続いてよい文字。行末か、空白、コロン、かっこ、角かっこ、句点のどれかが来れば、後ろの文は読まずに捨てる。
// NFKC で畳んだ後の文字で書く。全角のコロンとかっこは、半角になっている。
const AFTER_WORD = /^(?:$|[\s:()[\]「」『』【】。.,、，])/u;

// 「提案」の行の値を読む。読めなければ undefined。「なし」は `null`。
// 番号は、`#` と数字の後ろに、行末か区切り(`AFTER_WORD`)が続けばよい。後ろの文は捨てる。後ろに別の番号(`#<数字>`)があれば、どちらか決められないので読まない。
// 捨てた文が空でないときは、`trailing` を true にする。
function readProposalValue(
  value: string,
  known: ReadonlySet<number>,
):
  | {
      readonly proposal: AuditSightingProposal;
      readonly trailing: boolean;
    }
  | null
  | undefined {
  const folded = value.normalize("NFKC");
  const none = folded.startsWith(AUDIT_PROPOSAL_NONE_WORD);
  if (none && AFTER_WORD.test(folded.slice(AUDIT_PROPOSAL_NONE_WORD.length))) {
    return null;
  }
  const numbered = /^#\s*(\d+)/u.exec(folded);
  if (numbered !== null) {
    const rest = folded.slice(numbered[0].length);
    if (!AFTER_WORD.test(rest) || /#\s*\d/u.test(rest)) return undefined;
    const number = Number(numbered[1]);
    return known.has(number)
      ? {
          proposal: { kind: "existing", number },
          trailing: rest.trim() !== "",
        }
      : undefined;
  }
  if (!value.startsWith(AUDIT_PROPOSAL_NEW_WORD)) return undefined;
  const rest = value.slice(AUDIT_PROPOSAL_NEW_WORD.length).trimStart();
  if (!/^[:：]/u.test(rest)) return undefined;
  const title = normalizeProposalTitle(rest.slice(1));
  return title === undefined
    ? undefined
    : { proposal: { kind: "new", title }, trailing: false };
}

// 指摘の本文の、空でない行と、そのうち先頭の決まった行の数と、先頭の行から見出しの値を読む関数。見出しが重なるか、なければ undefined を返す。
function headOf(body: string) {
  const all = stripInvisibleCharacters(body)
    .split("\n")
    .filter((line) => line.trim() !== "");
  const four = all.slice(0, 4).map(splitLabeled);
  const length = four.some((line) => line?.label === AUDIT_ASPECT_LINE_LABEL)
    ? 4
    : 3;
  const find = (label: string): string | undefined => {
    const hits = four.slice(0, length).filter((line) => line?.label === label);
    return hits.length === 1 ? hits[0]?.value : undefined;
  };
  return { all, length, find };
}

// 「観点」の行の値を読む。`none` は「なし」で、行がないか、決まった語でなければ null。
function aspectOfValue(value = ""): AuditFindingAspect | null {
  const folded = value.normalize("NFKC");
  if (isReviewAspect(folded)) return folded;
  return folded.startsWith(AUDIT_PROPOSAL_NONE_WORD) &&
    AFTER_WORD.test(folded.slice(AUDIT_PROPOSAL_NONE_WORD.length))
    ? "none"
    : null;
}

/**
 * 監査の指摘の本文から、「観点」の行だけを読む。
 *
 * 提案が「なし」の指摘と、ほかの行を読めない指摘も含めて、すべての指摘の観点を数えるために使う。提案に当たった記録は、案を持つ指摘しか持たない。
 *
 * @param body 指摘の本文。
 * @returns 観点の ID。どれにも当たらないと答えた(「なし」)なら `none`。行がないか、読めなければ null。
 */
export function auditFindingAspectOf(body: string): AuditFindingAspect | null {
  return aspectOfValue(headOf(body).find(AUDIT_ASPECT_LINE_LABEL));
}

/**
 * 監査の指摘の本文から、「防げた段」の行だけを読む。
 *
 * すべての指摘を、レビューで防げたものかで分けて数えるために使う。`auditFindingAspectOf` と同じく、ほかの行を読めなくても読む。
 *
 * @param body 指摘の本文。
 * @returns 段の語。行がないか、決まった語でなければ null。
 */
export function auditFindingStageOf(
  body: string,
): AuditPreventableStage | null {
  const stage = headOf(body).find(AUDIT_STAGE_LINE_LABEL) ?? "";
  return isAuditPreventableStage(stage) ? stage : null;
}

// 先頭の空でない行から、見出しの値を読む。順は問わない。必ず要る3つの見出しが重なるか、足りなければ undefined。
// 先頭の行は、4行の中に「観点」があれば4行で、なければ3行である。観点を頼む前の監査は、3行だけを書いている。
// 観点の行が読めなくても、指摘は読む。案の数え方を、観点の書き損じで減らさないため。
// `laterLabeled` は、先頭の行より後に、必ず要る見出しの語とコロンで始まる行があるか。
function readHeadLines(body: string):
  | {
      readonly stage: string;
      readonly target: string;
      readonly proposal: string;
      readonly aspect: ReviewAspect | null;
      readonly laterLabeled: boolean;
    }
  | undefined {
  const { all, length, find } = headOf(body);
  const stage = find(AUDIT_STAGE_LINE_LABEL);
  const target = find(AUDIT_TARGET_LINE_LABEL);
  const proposal = find(AUDIT_PROPOSAL_LINE_LABEL);
  if (stage === undefined || target === undefined || proposal === undefined) {
    return undefined;
  }
  const laterLabeled = all.slice(length).some((line) => {
    const found = splitLabeled(line)?.label;
    return HEAD_LABELS.some((label) => label === found);
  });
  const aspect = aspectOfValue(find(AUDIT_ASPECT_LINE_LABEL));
  return {
    stage,
    target,
    proposal,
    aspect: aspect === "none" ? null : aspect,
    laterLabeled,
  };
}

/**
 * 監査の指摘の文から、集計のための印を外し、人が読む文だけを残す。
 *
 * 見出しからは、先頭の重さの印(`【中】` など)を外す。本文からは、先頭の決まった行(「防げた段」など)を外す。
 * どちらも、画面が別の欄で見せる値である。
 * 先頭の決まった行がそろっていなければ、本文は、どの行も外さない。外すと、指摘の文を消すおそれがあるため。
 * 見出しが印だけなら、見出しも、そのまま返す。
 *
 * @param finding 報告の指摘。
 */
export function auditFindingProse(finding: {
  readonly title: string;
  readonly body: string;
}): { readonly title: string; readonly body: string } {
  const heading = stripInvisibleCharacters(finding.title).trim();
  const mark = AUDIT_SEVERITY_MARKS.find((each) => heading.startsWith(each));
  const title = heading.slice(mark?.length ?? 0).trim();
  const body = stripInvisibleCharacters(finding.body);
  return {
    title: title === "" ? heading : title,
    body: (readHeadLines(finding.body) === undefined
      ? body
      : withoutFirstLines(body, headOf(finding.body).length)
    ).trim(),
  };
}

// 先頭から、空でない行を `count` 行だけ外す。
function withoutFirstLines(text: string, count: number): string {
  const lines = text.split("\n");
  let left = count;
  const start = lines.findIndex((line) => {
    if (left === 0) return true;
    if (line.trim() !== "") left -= 1;
    return false;
  });
  return start < 0 ? "" : lines.slice(start).join("\n");
}

/**
 * 保存した値が、「防げた段」の語かを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditPreventableStage(
  value: string,
): value is AuditPreventableStage {
  return isOneOf(AUDIT_PREVENTABLE_STAGES, value);
}

/**
 * 保存した値が、「直す所」の語かを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditFixTarget(value: string): value is AuditFixTarget {
  return isOneOf(AUDIT_FIX_TARGETS, value);
}

/**
 * 保存した値が、指摘の重さかを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditSeverity(value: string): value is AuditSeverity {
  return isOneOf(AUDIT_SEVERITIES, value);
}

/**
 * 監査が見つけた、プロダクトのコードの不具合。人が、直すかを1件ずつ決める。
 *
 * `title` と `body` は、集計のための印を外した文である(`auditFindingProse`)。監査のエージェントが書いた文なので、データとして扱う。
 */
export type AuditDefectFinding = {
  readonly severity: AuditDefectSeverity;
  readonly title: string;
  readonly body: string;
  /** 根拠のファイル(`src/foo/bar.ts:42`)。1件が1行。 */
  readonly references: readonly string[];
};

/** 不具合として残す重さ。軽微なものは、使う人の結果を変えないので、報告にだけ残す。 */
const AUDIT_DEFECT_SEVERITIES = [
  "critical",
  "moderate",
] as const satisfies readonly AuditSeverity[];

/** 不具合として残す重さ。 */
export type AuditDefectSeverity = (typeof AUDIT_DEFECT_SEVERITIES)[number];

/**
 * 保存した値が、不具合として残す重さかを答える。読み戻すときの確かめに使う。
 *
 * @param value 確かめる値。
 */
export function isAuditDefectSeverity(
  value: string | undefined,
): value is AuditDefectSeverity {
  return isOneOf(AUDIT_DEFECT_SEVERITIES, value);
}

/**
 * 監査の報告の指摘から、プロダクトのコードの不具合を読む。
 *
 * 残すのは、「直す所」にプロダクトのコードを含み、重さが中以上の指摘である。
 * 「提案」の行は読まない。提案を数えられない指摘でも、不具合は消さないため。
 * 重さか「直す所」を読めない指摘は、残さない。`readAuditFindings` が、読めない指摘として数え、人に回す。
 *
 * @param findings 報告の指摘。
 * @returns 不具合。報告の並びのまま。
 */
export function readAuditDefects(
  findings: readonly {
    readonly title: string;
    readonly body: string;
    readonly references: readonly string[];
  }[],
): readonly AuditDefectFinding[] {
  return findings.flatMap((finding) => {
    const severity = readSeverity(finding.title);
    const target = readHeadLines(finding.body)?.target;
    if (
      !isAuditDefectSeverity(severity) ||
      target === undefined ||
      !isAuditFixTarget(target) ||
      target === AUDIT_FIX_TARGET_FACTORY
    ) {
      return [];
    }
    return [
      {
        severity,
        ...auditFindingProse(finding),
        references: finding.references,
      },
    ];
  });
}

/** 監査の報告の指摘から読んだもの(`readAuditFindings`)。 */
export type AuditFindingsReading = {
  /** 提案に当たった指摘。台帳に記録して数える。 */
  readonly sightings: readonly AuditSighting[];
  /** 「提案」が「なし」の指摘。数える相手がないので、台帳には記録しない。 */
  readonly withoutProposal: readonly Omit<AuditSighting, "proposal">[];
  /** 読めなかった指摘の数。 */
  readonly unreadable: number;
};

/**
 * 監査の報告の指摘から、「重さ」「防げた段」「直す所」「提案」「観点」を読む。
 *
 * 次のどれかなら、その指摘は「読めない」として、数えない(`unreadable`)。
 * - 見出しの先頭に、重さの印がない
 * - 本文の先頭の空でない3行(「観点」の行があれば4行)が、必ず要る3つの見出しをそれぞれ1回ずつ持たない
 * - 「防げた段」と「直す所」の値が、一覧(`AUDIT_PREVENTABLE_STAGES`、`AUDIT_FIX_TARGETS`)にない
 * - 「提案」の値が、`#<番号>`(番号は `knownNumbers` にあるもの)、`新規: <題>`(整えて空でないもの)、`なし` のどれでもない
 *
 * 「観点」は、行がないか、決まった語でなければ null で、指摘は読む。
 * 見出しは、全角と半角のコロンのどちらでも、前後の空白があっても受ける。
 * 番号と「なし」は、後ろに行末、空白、コロン、かっこ、角かっこ、句点のどれかが続けば読み、後ろの文は捨てる。番号が2つある行は、読めない。
 * 読めた指摘でも、先頭の行より後に3つの見出しの語で始まる行があるか、案の番号の後ろに文が続くときは、`doubtful` を付ける。数え方は変えない。
 * 「提案」が「なし」の指摘は、読めた指摘だが、数える相手の案がないので、`withoutProposal` に分ける。
 * 新しい案を挙げる指摘は、先頭から `AUDIT_NEW_PROPOSALS_MAX` 件までを読む。超えた分は、読めないものとして数える。
 * 報告の指摘は、調査の報告の上限(8件)に、すでに切られている。
 *
 * @param findings 報告の指摘。並びの位置が、`index` になる。
 * @param knownNumbers いまある案の番号。
 */
export function readAuditFindings(
  findings: readonly { readonly title: string; readonly body: string }[],
  knownNumbers: ReadonlySet<number>,
): AuditFindingsReading {
  const sightings: AuditSighting[] = [];
  const withoutProposal: Omit<AuditSighting, "proposal">[] = [];
  let unreadable = 0;
  let created = 0;
  findings.forEach((finding, index) => {
    const severity = readSeverity(finding.title);
    const head = readHeadLines(finding.body);
    const read =
      head === undefined
        ? undefined
        : readProposalValue(head.proposal, knownNumbers);
    if (
      severity === undefined ||
      head === undefined ||
      !isAuditPreventableStage(head.stage) ||
      !isAuditFixTarget(head.target) ||
      read === undefined
    ) {
      unreadable += 1;
      return;
    }
    const answer = {
      index,
      severity,
      stage: head.stage,
      target: head.target,
      aspect: head.aspect,
      ...(read?.trailing === true || head.laterLabeled
        ? ({ doubtful: true } as const)
        : {}),
    };
    if (read === null) {
      withoutProposal.push(answer);
      return;
    }
    const { proposal } = read;
    // 新しい案は、1つの監査で `AUDIT_NEW_PROPOSALS_MAX` 件まで。同じ題の指摘も、1件と数えず、1つずつ数える。
    if (proposal.kind === "new") {
      if (created >= AUDIT_NEW_PROPOSALS_MAX) {
        unreadable += 1;
        return;
      }
      created += 1;
    }
    sightings.push({ ...answer, proposal });
  });
  return { sightings, withoutProposal, unreadable };
}
