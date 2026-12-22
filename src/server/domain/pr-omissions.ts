import { proseText } from "@/server/domain/markdown-prose";

/**
 * 頼まれた部分を、誰が外したか。
 *
 * - `human`: 人が承認した要件の「今回はしないこと」にあるか、人が要件のやり直しの注文で外した
 * - `agent`: エージェントが、自分の判断で入れなかったか、入れられなかった
 */
export const OMISSION_DECIDERS = ["human", "agent"] as const;

/** 頼まれた部分を、誰が外したか(`OMISSION_DECIDERS`)。 */
type OmissionDecider = (typeof OMISSION_DECIDERS)[number];

/** 作業項目で頼まれたが、PR に入れなかった部分。文は、エージェントが書いた信頼しない文である。 */
export type PrOmission = {
  readonly part: string;
  readonly reason: string;
  readonly decidedBy: OmissionDecider;
};

/**
 * エージェントが返す、入れなかった部分の長さの上限。
 *
 * 節そのものの長さを抑える上限である。節は、エージェントの本文の後に足す。
 * 本文の長さは、ここでは抑えない。決まった形で読めた本文は、長さで切らないので、節と記録を足すと、GitHub の本文の上限(65,536字)を超えることがある。
 * 上限を超えた答えは、入れなかった部分を読めなかったものとして扱う(`src/server/infrastructure/agent/pr-text.ts`)。
 */
export const PR_OMISSION_LIMITS = {
  omitted: 15,
  part: 200,
  reason: 300,
} as const;

/** PR の本文に、ファクトリーが足す、入れなかった部分の節の見出し。修正の実行に、節を残すよう頼む文も使う。 */
export const OMISSIONS_HEADING = "## 頼まれた範囲で入れなかったこと";

/** 入れなかった部分を読めなかったときに、節に書く文。修正の実行に、この文を残すよう頼む文も使う。 */
export const OMISSIONS_UNREAD =
  "エージェントの答えから読めなかったため、確かめられていません。";

/** 人の修正依頼で変わった部分に添える文。修正の実行だけが、エージェントに書かせる。 */
export const REVISED_BY_HUMAN_LABEL = "人の修正依頼で変えた";

/** 部分ごとに添える、誰が外したかの文。修正の実行に、項目の形を伝える文も使う。 */
export const DECIDER_LABELS: Readonly<Record<OmissionDecider, string>> = {
  human: "人が承認した要件で外した",
  agent: "エージェントの判断で入れなかった",
};

/**
 * PR の本文に足す、頼まれた範囲で入れなかった部分の節を作る。
 *
 * 部分ごとに、理由と、誰が外したかを並べる。なければ「なし」と書く。
 * 読めなかったとき(`undefined`)は、読めなかったと書く。入れなかった部分が、ないと読めてしまわないため。
 * 部分と理由は、エージェントが書いた文なので、1行のふつうの文にしてから置く(`proseText`)。
 *
 * @param omitted エージェントが挙げた、入れなかった部分。読めなかったときは undefined。
 * @returns 見出しから始まる節。
 */
export function omissionsSection(
  omitted: readonly PrOmission[] | undefined,
): string {
  return [OMISSIONS_HEADING, omissionLines(omitted)].join("\n\n");
}

function omissionLines(omitted: readonly PrOmission[] | undefined): string {
  if (omitted === undefined) {
    return OMISSIONS_UNREAD;
  }
  if (omitted.length === 0) return "なし";
  return omitted
    .map((omission) =>
      [
        `- ${textOr(omission.part, "部分の説明なし")}`,
        `  - 理由: ${textOr(omission.reason, "理由なし")}`,
        `  - ${DECIDER_LABELS[omission.decidedBy]}`,
      ].join("\n"),
    )
    .join("\n");
}

function textOr(text: string, fallback: string): string {
  const prose = proseText(text);
  return prose === "" ? fallback : prose;
}

/**
 * PR が、元の Issue を閉じてよいかを答える。
 *
 * 閉じるのは、入れなかった部分が、人が外したもの(`human`)だけのときである。範囲を人が決めて承認したので、Issue の仕事は、この PR で終わる。
 * エージェントが入れなかった部分があるときと、読めなかったとき(`undefined`)は、閉じない。頼んだことを終えないまま、Issue が閉じないため。
 *
 * @param omitted エージェントが挙げた、入れなかった部分。読めなかったときは undefined。
 */
export function closesIssue(
  omitted: readonly PrOmission[] | undefined,
): boolean {
  return (
    omitted !== undefined &&
    omitted.every((omission) => omission.decidedBy === "human")
  );
}

/**
 * 本文の、入れなかった部分の節に、エージェントの判断で外した部分があるかを答える。
 *
 * 修正の実行が書き直した本文は、節が文だけで返るので、部分に添える行で見分ける。
 * 人が外した(`HUMAN_DECISIONS`)と読めない部分は、エージェントが外したものとして扱う。書き方のゆれで、頼んだことを終えないまま、Issue が閉じないため。
 * 「なし」だけの節と、読めなかったと書いた文(`OMISSIONS_UNREAD`)だけの節には、部分がない。
 *
 * @param prose 本文の、ファクトリーの記録と、Issue を閉じる行を含まない文。含めると、行を部分と取り違える。
 */
export function listsAgentOmission(prose: string): boolean {
  const lines = omissionsSectionLines(prose).filter(
    (line) => !NO_PART_LINES.has(plainStatement(line)),
  );
  const parts = listedParts(lines);
  // 箇条書きでない文だけの節は、誰が外したかを部分ごとに読めない。
  if (parts.length === 0) return lines.length > 0;
  return !parts.every(leftOutByHuman);
}

/**
 * 本文の、入れなかった部分の節に、一覧を読めなかったと書いた文(`OMISSIONS_UNREAD`)があるかを答える。
 *
 * @param prose 本文の、ファクトリーの記録の前の文。
 */
export function saysOmissionsUnread(prose: string): boolean {
  const unread = plainStatement(OMISSIONS_UNREAD);
  return omissionsSectionLines(prose).some((line) =>
    plainStatement(line).includes(unread),
  );
}

const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+/;

// 節の、見出しの後の行。字下げは、部分の区切りを読むために残す。文字のない行(空の行、`---` など)は除く。
// 節は、次の見出しか、節の文の後に続く折りたたみの前で終わる。
// 文の前にある折りたたみは、一覧を包んだものとみて読む。読まないと、部分を見落とし、Issue が閉じるため。
function omissionsSectionLines(prose: string): readonly string[] {
  const lines = prose.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === OMISSIONS_HEADING);
  if (start === -1) return [];
  const section = lines.slice(start + 1);
  const firstText = section.findIndex(hasText);
  const end = section.findIndex(
    (line, at) =>
      /^\s*##? /.test(line) || (at > firstText && /^\s*<details\b/i.test(line)),
  );
  return (end === -1 ? section : section.slice(0, end)).filter(hasText);
}

function hasText(line: string): boolean {
  return /[\p{L}\p{N}]/u.test(line);
}

// 節の行を、部分ごとに分ける。最も浅い箇条書きの項目を、部分の始まりとする。その前の文は、前置きとして読まない。
function listedParts(lines: readonly string[]): readonly (readonly string[])[] {
  const indents = lines.map((line) => LIST_ITEM.exec(line)?.[1]?.length);
  const top = Math.min(...indents.filter((indent) => indent !== undefined));
  const starts = indents.flatMap((indent, at) => (indent === top ? [at] : []));
  return starts.map((start, at) => lines.slice(start, starts[at + 1]));
}

// 部分の説明の行(最初の行)は、誰が外したかの文と取り違えないよう、読まない。
function leftOutByHuman(part: readonly string[]): boolean {
  const statements = part.slice(1).map(plainStatement);
  return (
    statements.some((statement) => HUMAN_DECISIONS.has(statement)) &&
    !statements.includes(plainStatement(DECIDER_LABELS.agent))
  );
}

// 行を、書き方のゆれ(箇条書きの記号、「誰が外したか: 」、句点、空白、囲む記号)を除いた文にする。
function plainStatement(line: string): string {
  return line
    .replace(LIST_ITEM, "")
    .replace(/[\s。.「」`*_]/gu, "")
    .replace(/^誰が外したか[:\uFF1A]/u, "");
}

const NO_PART_LINES: ReadonlySet<string> = new Set(
  ["なし", OMISSIONS_UNREAD].map(plainStatement),
);

const HUMAN_DECISIONS: ReadonlySet<string> = new Set(
  [DECIDER_LABELS.human, REVISED_BY_HUMAN_LABEL].map(plainStatement),
);
