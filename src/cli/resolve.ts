import type { AfkApi, Product } from "@/cli/client";
import { CliError, failure } from "@/cli/errors";
import { type Safe, type SafeText, toSafe } from "@/cli/lib/safe";
import { excerpt, toOneLine, truncate } from "@/cli/lib/text";
import type { WorkItemSummary } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { LIST_MAX_LIMIT } from "@/shared/server-limits";
import { workItemDigits, workItemRef } from "@/shared/work-item-ref";

// 終わったタスクを読む件数。API が受け付ける上限である。
const FINISHED_LIMIT = LIST_MAX_LIMIT;

// 先頭から指す ID の最小の長さ。UUID の先頭は時刻なので、短すぎると近い時刻のタスクに当たりすぎる。
const MIN_PREFIX_LENGTH = 4;

// 候補の一覧に出すタイトルの幅。
const CANDIDATE_TITLE_WIDTH = 40;

const ID_PREFIX_REF = /^[0-9a-f-]+$/i;
const FULL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * タスクの指定そのものの誤り。読めない、見つからない、複数に当たる。
 *
 * つながらない、答えが遅い、想定外の応答といった、指定のせいではない失敗(`CliError`)と見分けるために使う。
 */
export class RefFailure extends CliError {}

const REF_HINT = `番号（16 や AFK-16）か、ID の先頭4文字以上（01a24f38 など）で書いてください。番号は ${COMMAND_NAME} list で分かります。`;

/** 指されたタスク。操作に使う欄だけを持つ。 */
export type ResolvedItem = Safe<
  Pick<WorkItemSummary, "id" | "number" | "title" | "status">
>;

type ItemRef =
  | { readonly kind: "number"; readonly number: number }
  | { readonly kind: "prefix"; readonly prefix: string }
  | { readonly kind: "id"; readonly id: string };

function parseItemRef(text: string): ItemRef {
  const digits = workItemDigits(text);
  if (digits !== undefined) return { kind: "number", number: Number(digits) };
  if (FULL_ID.test(text)) return { kind: "id", id: text.toLowerCase() };
  const compact = text.replaceAll("-", "").toLowerCase();
  if (ID_PREFIX_REF.test(text) && compact.length >= MIN_PREFIX_LENGTH) {
    return { kind: "prefix", prefix: compact };
  }
  throw new RefFailure(`タスクの指定を読めません: ${text}`, 2, REF_HINT);
}

// 一覧から探す指定(番号と、ID の先頭)。完全な ID は、一覧を読まずに引く。
type ListRef = Exclude<ItemRef, { readonly kind: "id" }>;

function matches(item: ResolvedItem, ref: ListRef): boolean {
  return ref.kind === "number"
    ? item.number === ref.number
    : item.id.replaceAll("-", "").startsWith(ref.prefix);
}

function describeRef(ref: ItemRef, text: string): string {
  return ref.kind === "number" ? workItemRef(ref.number) : `ID ${text}`;
}

function candidateLine(item: ResolvedItem): string {
  return `  ${workItemRef(item.number)}  ${item.id}  ${truncate(toOneLine(item.title), CANDIDATE_TITLE_WIDTH)}`;
}

// 指されたタスクの、操作に使う欄。
function pick(item: ResolvedItem): ResolvedItem {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    status: item.status,
  };
}

/** タスクを、利用者が書いた指定から ID に引く道具。 */
export type ItemResolver = {
  /**
   * 番号か ID の先頭から、タスクを1件に決める。
   *
   * 番号は、終わっていないタスクから、なければ終わったタスクから探す。ID の先頭は、両方から探し、複数に当たれば止まる。
   * 終わったタスクは、新しい1000件までしか読まない。完全な ID(UUID)で指すと、古いタスクも、1件を直に引く。
   * 消したタスクは、一覧に出ないので引けない(`afktory restore` は完全な ID を受ける)。
   *
   * @param text 利用者が書いた指定。
   * @throws {CliError} 指定を読めないとき(2)、見つからないとき、複数に当たったとき(1)。
   */
  readonly resolve: (text: string) => Promise<ResolvedItem>;
};

/**
 * タスクの指定を解く道具を作る。一覧は、1回の呼び出しの中で、必要になったときに1度だけ読む。
 *
 * @param api 一覧と1件を読む操作。
 */
export function createItemResolver(
  api: Pick<AfkApi, "listWorkItems" | "listFinishedWorkItems" | "getWorkItem">,
): ItemResolver {
  let unfinished: Promise<readonly ResolvedItem[]> | undefined;
  let finished:
    | Promise<{ readonly items: readonly ResolvedItem[]; hasMore: boolean }>
    | undefined;
  const readUnfinished = () =>
    (unfinished ??= api.listWorkItems().then((list) => toSafe(list.items)));
  const readFinished = () =>
    (finished ??= api
      .listFinishedWorkItems({ limit: FINISHED_LIMIT, productId: undefined })
      .then((page) => ({
        items: toSafe(page.items),
        hasMore: page.hasMore,
      })));

  // 見つからなかったときの失敗。終わったタスクを新しい1000件までしか読んでいないときは、そのことを添える。
  function notFound(ref: ItemRef, text: string, truncated: boolean) {
    const lines = [
      `一覧は ${COMMAND_NAME} list（終わったタスクは ${COMMAND_NAME} list --done）で見られます。`,
    ];
    if (truncated) {
      lines.push(
        `見つからなかったタスクは終わったタスクの新しい${FINISHED_LIMIT}件より古いのかもしれません。完全な ID（UUID）で指してください。`,
      );
    }
    return new RefFailure(
      `${describeRef(ref, text)} のタスクは見つかりません。`,
      1,
      lines.join("\n"),
    );
  }

  return {
    async resolve(text) {
      const trimmed = text.trim();
      const ref = parseItemRef(trimmed);
      if (ref.kind === "id") {
        // 完全な ID は、一覧を読まずに、1件を直に引く。一覧の件数の上限に縛られない。
        const detail = await api.getWorkItem(ref.id);
        if (detail === undefined) throw notFound(ref, trimmed, false);
        return pick(toSafe(detail));
      }
      let found = (await readUnfinished()).filter((item) => matches(item, ref));
      let truncated = false;
      // 番号は一意なので、終わっていないタスクで見つかれば、終わったタスクは読まない。
      if (ref.kind === "prefix" || found.length === 0) {
        const page = await readFinished();
        truncated = page.hasMore;
        found = [...found, ...page.items.filter((item) => matches(item, ref))];
      }
      const [only, ...others] = found;
      if (only === undefined) throw notFound(ref, trimmed, truncated);
      if (others.length > 0) {
        throw new RefFailure(
          `${describeRef(ref, trimmed)} に当たるタスクが${found.length}件あります。`,
          1,
          `番号か、もっと長い ID で指してください。\n${found.map(candidateLine).join("\n")}`,
        );
      }
      return pick(only);
    },
  };
}

// 複数の指定のうち、解けなかったものの失敗。解けなかった指定ごとの文を並べ、次の手は、同じ文を1度だけ書く。
function unresolved(
  problems: readonly { readonly text: string; readonly error: RefFailure }[],
): CliError {
  const hints = problems.flatMap(({ error }) =>
    (error.hint ?? "").split("\n").filter((line) => line !== ""),
  );
  const message = "指定を解けないタスクがあるので何も変えていません。";
  const lines = [
    ...problems.map(({ text, error }) => `${excerpt(text)}: ${error.message}`),
    ...new Set(hints),
  ].join("\n");
  // 解けない理由が、どれも書き方の誤りなら、使い方の誤りとして伝える。
  return new CliError(
    message,
    problems.every(({ error }) => error.exitCode === 2) ? 2 : 1,
    lines,
  );
}

/**
 * 複数の指定を、先にすべて解く。1つでも解けなければ、何も操作させずに止める。
 *
 * 1つだけの指定は、その失敗をそのまま投げる。同じタスクを指していれば、1件にまとめる。
 * 指定そのものの誤り(`RefFailure`)だけを、解けない指定として集める。つながらないなどの失敗は、最初の1回で、そのまま投げる。
 *
 * @param resolver タスクの指定を解く道具。
 * @param texts 利用者が書いた指定。
 * @returns 指されたタスク。指定の順で、重複を除く。
 * @throws {CliError} 解けない指定があるとき。サーバーとの通信の失敗のときは、その失敗。
 */
export async function resolveItems(
  resolver: ItemResolver,
  texts: readonly string[],
): Promise<ResolvedItem[]> {
  const items = new Map<string, ResolvedItem>();
  const problems: { readonly text: string; readonly error: RefFailure }[] = [];
  for (const text of texts) {
    try {
      const item = await resolver.resolve(text);
      items.set(item.id, item);
    } catch (error) {
      // つながらないなどの、指定のせいではない失敗は、残りの指定を試さずに、そのまま投げる。
      if (!(error instanceof RefFailure)) throw error;
      problems.push({ text, error });
    }
  }
  const [first] = problems;
  if (first === undefined) return [...items.values()];
  if (texts.length === 1) throw first.error;
  throw unresolved(problems);
}

/**
 * 完全な ID の形か。
 *
 * @param text 調べる文字列。
 */
export function isFullId(text: string): boolean {
  return FULL_ID.test(text);
}

/** タスクを指す文字列を、`タスクの名前` の文にする。 */
export function nameOf(item: {
  readonly number: number;
  readonly title: SafeText;
}): string {
  return `${workItemRef(item.number)} 「${toOneLine(item.title)}」`;
}

/**
 * プロダクトを、名前か ID から1つに決める。
 *
 * 完全な ID、名前(大文字小文字を区別しない)、ID の先頭の順に探す。
 *
 * @param products 生きているプロダクト。
 * @param text 利用者が書いた指定。
 * @throws {CliError} 見つからないとき、ID の先頭が複数に当たるとき。
 */
export function resolveProduct(
  products: readonly Safe<Product>[],
  text: string,
): Safe<Product> {
  const wanted = text.trim();
  const lower = wanted.toLowerCase();
  const exact =
    products.find((product) => product.id.toLowerCase() === lower) ??
    products.find((product) => product.name.toLowerCase() === lower);
  if (exact !== undefined) return exact;
  const compact = lower.replaceAll("-", "");
  const byPrefix =
    ID_PREFIX_REF.test(wanted) && compact.length >= MIN_PREFIX_LENGTH
      ? products.filter((product) =>
          product.id.replaceAll("-", "").startsWith(compact),
        )
      : [];
  const [only, ...others] = byPrefix;
  if (only !== undefined && others.length === 0) return only;
  if (only !== undefined) {
    throw failure(
      `ID ${wanted} に当たるプロダクトが${byPrefix.length}件あります。`,
      `名前か、もっと長い ID で指してください。\n${byPrefix.map((product) => `  ${toOneLine(product.name)}  ${product.id}`).join("\n")}`,
    );
  }
  throw failure(
    `プロダクト「${toOneLine(wanted)}」は見つかりません。`,
    `名前と ID は ${COMMAND_NAME} products で見られます。プロダクトの登録は画面でします。`,
  );
}
