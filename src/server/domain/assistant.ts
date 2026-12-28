import type { AssistantTool } from "@/server/domain/assistant-tools";
import {
  docHeadingAnchor,
  splitDocSections,
} from "@/server/domain/doc-sections";
import { workItemDigits } from "@/server/domain/work-item-ref";

/**
 * アシスタントの上限。設定にはしない。
 *
 * 1問の金額と時間は、実行の上限とは別である。
 */
export const ASSISTANT_LIMITS = {
  /** 1問が使える金額(米ドル)。最初の1問は、使い方のページをキャッシュに書くので、0.25ドルほどかかる。 */
  budgetUsd: 0.5,
  /** 1問でエージェントが使える時間(ミリ秒)。 */
  timeoutMs: 60_000,
  /** 質問の長さ(UTF-16 の単位)。 */
  question: 2000,
  /** 送れる、今までの会話の往復の数。 */
  turns: 6,
  /** 今までの会話の、1つの文の長さ(UTF-16 の単位)。 */
  turnText: 8000,
  /** 状況に載せる、終わっていないタスクの数。 */
  listedItems: 50,
  /** 1問で引ける道具の回数。 */
  toolCalls: 10,
  /** 答えの下に出す根拠の数。 */
  sources: 5,
} as const;

/** 答えの根拠。画面の中のリンクになる、実在するものだけを指す。 */
export type AssistantSource =
  | {
      readonly type: "doc";
      /** 使い方のページの名前。 */
      readonly page: string;
      /** ページの中の見出しの名前(リンクの `#` の後ろ)。ページ全体を指すときは null。 */
      readonly heading: string | null;
    }
  | {
      readonly type: "work_item";
      readonly number: number;
      readonly id: string;
      readonly title: string;
    };

/** エージェントが道具を引いていること。 */
export type AssistantToolUse =
  | {
      readonly type: "tool";
      readonly tool: Exclude<AssistantTool, "read_work_item">;
    }
  | {
      readonly type: "tool";
      readonly tool: "read_work_item";
      /** 読んでいるタスクの番号。エージェントが渡した番号を読めなければ null。 */
      readonly number: number | null;
    };

/** 答えが途中で終わった理由。 */
export type AssistantFailure =
  "timed_out" | "budget_exceeded" | "usage_limited" | "failed";

/**
 * 答えの途中で起きること。画面へ、起きた順に流す。
 *
 * - `text`: 足していく文字
 * - `reset`: ここまでの文字を捨てる。道具を引く前の前置きと、書き直した答えの前の文字が、答えに残らないようにする
 * - `tool`: 道具を引いている
 * - `done`: 答え終えた
 * - `failed`: 途中で終わった。届いた文字は残す
 */
export type AssistantEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reset" }
  | AssistantToolUse
  | { readonly type: "done"; readonly sources: readonly AssistantSource[] }
  | { readonly type: "failed"; readonly reason: AssistantFailure };

/** 根拠の行の頭。エージェントに書かせる形(`assistantSystemPrompt`)と、切り取る側(`createAnswerFilter`)が使う。 */
export const SOURCES_MARK = "SOURCES:";

/** 答えの文字から、根拠の行を切り取るもの。 */
export type AnswerFilter = {
  /**
   * 届いた文字を渡す。
   *
   * @returns 画面へ流してよい文字。根拠の行かもしれない間は、止めておくので空になる。
   */
  push(text: string): string;
  /**
   * 終わりを伝える。
   *
   * @returns 止めていた文字のうち、流してよいもの。行の頭の空白だけなら空。
   */
  end(): string;
  /** 切り取った根拠の行の、印の後ろ。なければ空。いくつもあれば、最後のもの。 */
  sources(): string;
};

// 行の頭の、飾りの印と空白。印を太字などで書かれても、根拠の行として切り取るため。
const DECORATION = /^[\s*_`>-]+/;

/**
 * 答えの文字を、届いた順に流しながら、根拠の行だけを切り取るものを作る。
 *
 * 行の頭が印(`SOURCES_MARK`)の途中と同じ間だけ止め、違うと分かれば流す。
 * 空の行も、次の文字が届くまで止める。根拠の行の前の空行が、答えの終わりに残らないようにするため。
 */
export function createAnswerFilter(): AnswerFilter {
  // `held` は止めている文字、`line` はそのうち今の行の分。`cut` は、今いる行を切り取っているか。
  let mode: "head" | "body" | "cut" = "head";
  let held = "";
  let line = "";
  let cut = "";

  function atHead(char: string): string {
    if (char === "\n") {
      const blank = line.trim() === "";
      const out = blank ? "" : held;
      held = blank ? held + char : char;
      line = "";
      return out;
    }
    held += char;
    line += char;
    const text = line.replace(DECORATION, "");
    if (text === SOURCES_MARK) {
      mode = "cut";
      held = "";
      cut = "";
      return "";
    }
    if (SOURCES_MARK.startsWith(text)) return "";
    mode = "body";
    const out = held;
    held = "";
    return out;
  }

  function take(char: string): string {
    if (mode === "head") return atHead(char);
    if (char !== "\n") {
      if (mode === "body") return char;
      cut += char;
      return "";
    }
    mode = "head";
    held = char;
    line = "";
    return "";
  }

  return {
    push: (text) => Array.from(text, take).join(""),
    end: () => (line.trim() === "" ? "" : held),
    sources: () => cut,
  };
}

/** 根拠の行に書かれた、確かめる前の指す先。 */
type SourceReference =
  | {
      readonly type: "doc";
      readonly page: string;
      readonly heading: string | null;
    }
  | { readonly type: "work_item"; readonly number: number };

const DOC_REFERENCE = /^(?:docs\/)?guide\/([\w-]+)\.md(?:#(.+))?$/;

// 根拠の区切り。見出しも「、」を含むので、次の根拠の頭の前だけで分ける。
const REFERENCE_SEPARATOR =
  /[,、](?=[\s*_`]*(?:(?:docs\/)?guide\/|(?:#|AFK-)\d))/i;

// 番号の桁の上限。これより長い数字は、タスクの番号ではない。
const ITEM_DIGITS_MAX = 9;

function referenceOf(text: string): SourceReference | undefined {
  const trimmed = text.replace(/^[\s*_`]+|[\s*_`]+$/g, "");
  const digits = workItemDigits(trimmed);
  if (digits !== undefined && digits.length <= ITEM_DIGITS_MAX) {
    return { type: "work_item", number: Number(digits) };
  }
  const [, page, heading] = DOC_REFERENCE.exec(trimmed) ?? [];
  if (page === undefined) return undefined;
  return { type: "doc", page, heading: heading ?? null };
}

/**
 * 根拠の行から、実在するものだけを、画面のリンクにする。
 *
 * ページがなければ捨てる。ページはあって見出しがなければ、ページ全体を指す。
 * 番号の項目がなければ捨てる。読めない形と、使い方のページでない文書も捨てる。
 *
 * @param line 根拠の行の、印の後ろ(`AnswerFilter.sources`)。エージェントが書いた、信頼しない文である。
 * @param guide 使い方のページ。
 * @param findWorkItem 番号のタスクを引く関数。削除したタスクは返さない。
 * @returns 書かれた順で、重ねない。`ASSISTANT_LIMITS.sources` 件まで。
 */
export function resolveSources(
  line: string,
  guide: readonly { readonly name: string; readonly markdown: string }[],
  findWorkItem: (
    number: number,
  ) => { readonly id: string; readonly title: string } | undefined,
): readonly AssistantSource[] {
  const found = new Map<string, AssistantSource>();
  for (const text of line.split(REFERENCE_SEPARATOR)) {
    const source = resolveReference(referenceOf(text), guide, findWorkItem);
    if (source !== undefined) found.set(JSON.stringify(source), source);
  }
  return [...found.values()].slice(0, ASSISTANT_LIMITS.sources);
}

function resolveReference(
  reference: SourceReference | undefined,
  guide: Parameters<typeof resolveSources>[1],
  findWorkItem: Parameters<typeof resolveSources>[2],
): AssistantSource | undefined {
  if (reference === undefined) return undefined;
  if (reference.type === "work_item") {
    const { number } = reference;
    const item = findWorkItem(number);
    return item === undefined
      ? undefined
      : { type: "work_item", number, id: item.id, title: item.title };
  }
  const page = guide.find(({ name }) => name === reference.page);
  if (page === undefined) return undefined;
  const anchor =
    reference.heading === null ? null : docHeadingAnchor(reference.heading);
  // 画面が見出しに名前を付けるのは、`##` と `###` だけである。
  const exists = splitDocSections(page.name, page.markdown).some(
    (section) => section.level >= 2 && section.anchor === anchor,
  );
  return { type: "doc", page: page.name, heading: exists ? anchor : null };
}
