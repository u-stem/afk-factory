import {
  flatText,
  proseText,
  unescapeProse,
} from "@/server/domain/markdown-prose";

/**
 * 頼まれた部分を、誰が外したか。
 *
 * - `human`: 承認した要件の「今回はしないこと」にあるか、人が要件のやり直しの注文で外した
 * - `agent`: エージェントが、自分の判断で入れなかったか、入れられなかった
 */
export const OMISSION_DECIDERS = ["human", "agent"] as const;

/** 頼まれた部分を、誰が外したか(`OMISSION_DECIDERS`)。 */
type OmissionDecider = (typeof OMISSION_DECIDERS)[number];

/** タスクで頼まれたが、PR に入れなかった部分。文は、エージェントが書いた信頼しない文である。 */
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
export const OMISSIONS_HEADING = "## 依頼の範囲で対応しなかったこと";

/** 入れなかった部分を読めなかったときに、節に書く文。修正の実行に、この文を残すよう頼む文も使う。 */
export const OMISSIONS_UNREAD =
  "エージェントの回答から読み取れなかったため、確認できていません。";

/** 修正依頼で変わった部分に添える文。修正の実行だけが、エージェントに書かせる。依頼は MCP の入口からも出せるので、だれの依頼かは言わない。 */
export const REVISED_BY_HUMAN_LABEL = "修正依頼で変えた";

/** 部分ごとに添える、誰が外したかの文。修正の実行に、項目の形を伝える文も使う。要件は、MCP からも承認できるので、だれが承認したかは言わない。 */
export const DECIDER_LABELS: Readonly<Record<OmissionDecider, string>> = {
  human: "承認した要件で外した",
  agent: "エージェントの判断で対応しなかった",
};

// 前の版が PR の本文に書いた文と、今の文の組。
// 残す理由: 前の版で作った PR の節を読めないと、エージェントが対応しなかった部分を見落とし、マージで元の Issue を閉じるため。
// 消してよい条件: 前の版で作った PR がすべて閉じ、残った元の Issue の知らせにも、その PR が出なくなったとき。
const FORMER_WORDS = [
  ["## 頼まれた範囲で入れなかったこと", OMISSIONS_HEADING],
  [
    "エージェントの答えから読めなかったため、確かめられていません。",
    OMISSIONS_UNREAD,
  ],
  ["エージェントの判断で入れなかった", DECIDER_LABELS.agent],
  ["人が承認した要件で外した", DECIDER_LABELS.human],
  ["人の修正依頼で変えた", REVISED_BY_HUMAN_LABEL],
] as const;

/**
 * 本文の、前の版が書いた節の文を、今の文に置き換える。今の文だけの本文は、そのまま返す。
 *
 * @param prose 本文の、ファクトリーの記録の前の文。
 */
export function withCurrentOmissionWords(prose: string): string {
  return FORMER_WORDS.reduce(
    (text, [former, current]) => text.replaceAll(former, current),
    prose,
  );
}

/**
 * PR の本文に足す、頼まれた範囲で入れなかった部分の節を作る。
 *
 * 部分ごとに、理由と、誰が外したかを並べ、折りたたみに入れる。件数と、エージェントの判断で外した数は、開かなくても見える所に書く。なければ「なし」と書く。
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
  const parts = omitted.map((omission) =>
    [
      `- ${textOr(omission.part, "部分の説明なし")}`,
      `  - 理由: ${textOr(omission.reason, "理由なし")}`,
      `  - ${DECIDER_LABELS[omission.decidedBy]}`,
    ].join("\n"),
  );
  const byAgent = omitted.filter(({ decidedBy }) => decidedBy === "agent");
  return [
    "<details>",
    `<summary>${omissionCountText(omitted.length, byAgent.length)}</summary>`,
    "",
    ...parts,
    "",
    "</details>",
  ].join("\n");
}

/**
 * 節に入れる、エージェントの文の、記号を整える前の文を並べる。秘密の値の走査に渡す(`flatText`)。
 *
 * @param omitted エージェントが挙げた、入れなかった部分。読めなかったときは undefined。
 * @returns 部分と理由。順は節と同じ。
 */
export function omissionSources(
  omitted: readonly PrOmission[] | undefined,
): string[] {
  return (omitted ?? []).flatMap(({ part, reason }) => [
    flatText(part),
    flatText(reason),
  ]);
}

/**
 * 入れなかった部分の数の文。折りたたみの名前にする。修正の実行に、数を直すよう頼む文も使う。
 *
 * @param all 入れなかった部分の数。
 * @param byAgent そのうち、エージェントの判断で外した数。
 * @returns 1行の文。タグは含まない。
 */
export function omissionCountText(all: number, byAgent: number): string {
  return `${all}件（エージェントの判断: ${byAgent}件）`;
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
 * 人が外した(`leftOutByHuman`)と読めない部分は、エージェントが外したものとして扱う。書き方のゆれで、頼んだことを終えないまま、Issue が閉じないため。
 * 「なし」だけの節と、読めなかったと書いた文(`OMISSIONS_UNREAD`)だけの節には、部分がない。「なし」は、0件の折りたたみに入っていてもよい。
 *
 * @param prose 本文の、ファクトリーの記録と、Issue を閉じる行を含まない文。含めると、行を部分と取り違える。
 */
export function listsAgentOmission(prose: string): boolean {
  const section = omissionsSectionLines(prose);
  const text = section.filter((line) => !FOLD_TAG.test(line));
  const lines = text.filter((line) => !saysNoPart(line));
  const parts = listedParts(lines);
  // 箇条書きでない文だけの節は、誰が外したかを部分ごとに読めない。空の折りたたみだけの節も、部分がないとは読めない。
  if (parts.length === 0) {
    return lines.length > 0 || (text.length === 0 && section.length > 0);
  }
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
  const lines = withCurrentOmissionWords(prose).split(/\r?\n/);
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

function leftOutByHuman(part: readonly string[]): boolean {
  const decidedBy = deciderOf(part);
  return decidedBy === "human" || decidedBy === "human_request";
}

// 部分を、誰が外したか。部分の説明の行(最初の行)は、誰が外したかの文と取り違えないよう、読まない。
// エージェントが外したと書いてあれば、人が外したとも書いてあっても、エージェントが外したものとする。
function deciderOf(part: readonly string[]): ListedOmission["decidedBy"] {
  const statements = new Set(part.slice(1).map(plainStatement));
  const found = DECIDER_STATEMENTS.find(([statement]) =>
    statements.has(statement),
  );
  return found === undefined ? "unreadable" : found[1];
}

/**
 * 本文から読み戻した、入れなかった部分の1つ。文は、エージェントが書いた信頼しない文である。
 *
 * `reason` は、理由が書いていなければ null。
 * `decidedBy` は、誰が外したか。`human_request` は、人か、利用者が判断を任せたエージェントの修正依頼で変えた部分、`unreadable` は、誰が外したかを読み取れない部分である。
 */
export type ListedOmission = {
  readonly part: string;
  readonly reason: string | null;
  readonly decidedBy: (typeof LISTED_OMISSION_DECIDERS)[number];
};

/** 本文から読み戻した部分の、誰が外したかの一覧。`ListedOmission.decidedBy` の値である。 */
export const LISTED_OMISSION_DECIDERS = [
  ...OMISSION_DECIDERS,
  "human_request",
  "unreadable",
] as const;

/** 本文から読み戻した、入れなかった部分。`unknown` は、確かめられないことで、部分がないことではない。 */
export type OmissionsReading =
  | { readonly kind: "listed"; readonly parts: readonly ListedOmission[] }
  | { readonly kind: "unknown" };

/**
 * PR の本文の、入れなかった部分の節を読み戻す。
 *
 * 「なし」だけの節は、部分のない `listed` にする。
 * 次のどれかなら `unknown` にする。部分がないと読めてしまわないため。
 * - 本文の控えがないか、節がないか、節に文がない
 * - 一覧を読めなかったと書いてある
 * - 箇条書きでない文だけの節で、部分ごとに読めない
 * - 「なし」の項目の下に、理由などの行が続き、部分がないのかを決められない
 *
 * @param prose 本文の、ファクトリーの記録と、Issue を閉じる行を含まない文。控えがなければ undefined。
 */
export function readOmissions(prose: string | undefined): OmissionsReading {
  if (prose === undefined || saysOmissionsUnread(prose)) {
    return { kind: "unknown" };
  }
  const text = omissionsSectionLines(prose).filter(
    (line) => !FOLD_TAG.test(line),
  );
  // 「なし」の行を除く前に確かめる。先に除くと、下に続く理由の行が、部分として読まれるため。
  if (listedParts(text).some(saysNoneWithDetails)) return { kind: "unknown" };
  const lines = text.filter((line) => !saysNoPart(line));
  const parts = listedParts(lines);
  if (parts.length === 0 && (text.length === 0 || lines.length > 0)) {
    return { kind: "unknown" };
  }
  return { kind: "listed", parts: parts.map(listedOmission) };
}

// 「なし」の項目に、「なし」でない行が続いているか。
function saysNoneWithDetails(part: readonly string[]): boolean {
  const isNone = part.map(saysNoPart);
  return isNone[0] === true && isNone.includes(false);
}

// 一覧を包んだ折りたたみの、タグだけの行。
const FOLD_TAG = /^\s*<\/?details\b[^>]*>\s*$/i;

// 部分がないことを言う行か。
function saysNoPart(line: string): boolean {
  return NO_PART_LINES.has(plainStatement(line));
}

// 理由の行の頭。
const REASON_LABEL = /^理由\s*[:\uFF1A]\s*/u;

// 部分の行を、部分、理由、誰が外したかに分ける。どれとも読めない行は、文を落とさないよう、理由に続ける。
function listedOmission(part: readonly string[]): ListedOmission {
  const lines = part.map((line) =>
    unescapeProse(line.replace(LIST_ITEM, "").trim()),
  );
  const reason = lines
    .slice(1)
    .filter((line) => !DECIDER_STATEMENT_SET.has(plainStatement(line)))
    .map((line) => line.replace(REASON_LABEL, ""))
    .join(" ")
    .trim();
  return {
    part: lines.slice(0, 1).join(""),
    reason: reason === "" ? null : reason,
    decidedBy: deciderOf(part),
  };
}

// 行を、書き方のゆれ(箇条書きの記号、「誰が外したか: 」、句点、空白、囲む記号)を除いた文にする。
function plainStatement(line: string): string {
  return line
    .replace(LIST_ITEM, "")
    .replace(/[\s。.「」`*_]/gu, "")
    .replace(/^誰が外したか[:\uFF1A]/u, "");
}

// 折りたたみの名前は、0件のものだけを含める。ほかの数の名前を除くと、中に部分が書かれていないとき、部分がないと読めてしまうため。
const NO_PART_LINES: ReadonlySet<string> = new Set(
  [
    "なし",
    OMISSIONS_UNREAD,
    `<summary>${omissionCountText(0, 0)}</summary>`,
  ].map(plainStatement),
);

// 誰が外したかの文と、その読み。先にあるものを優先する。
const DECIDER_STATEMENTS = [
  [plainStatement(DECIDER_LABELS.agent), "agent"],
  [plainStatement(REVISED_BY_HUMAN_LABEL), "human_request"],
  [plainStatement(DECIDER_LABELS.human), "human"],
] as const;

const DECIDER_STATEMENT_SET: ReadonlySet<string> = new Set(
  DECIDER_STATEMENTS.map(([statement]) => statement),
);
