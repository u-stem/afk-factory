import type { AfkApi, Product } from "@/cli/client";
import { failure, usageError } from "@/cli/errors";
import { type Safe, type SafeText, toSafe } from "@/cli/lib/safe";
import { toOneLine, truncate } from "@/cli/lib/text";
import type { WorkItemSummary } from "@/shared/api-types";

// 終わった項目を読む件数。API が受け付ける上限である。
const FINISHED_LIMIT = 1000;

// 先頭から指す ID の最小の長さ。UUID の先頭は時刻なので、短すぎると近い時刻の項目に当たりすぎる。
const MIN_PREFIX_LENGTH = 4;

// 候補の一覧に出すタイトルの幅。
const CANDIDATE_TITLE_WIDTH = 40;

const NUMBER_REF = /^#?(\d+)$/;
const ID_PREFIX_REF = /^[0-9a-f-]+$/i;
const FULL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REF_HINT =
  "番号（16 や #16）か、ID の先頭 4 文字以上（01a24f38 など）で書いてください。番号は afkctl list で分かります。";

/** 指された項目。操作に使う欄だけを持つ。 */
type ResolvedItem = Safe<
  Pick<WorkItemSummary, "id" | "number" | "title" | "status">
>;

type ItemRef =
  | { readonly kind: "number"; readonly number: number }
  | { readonly kind: "prefix"; readonly prefix: string }
  | { readonly kind: "id"; readonly id: string };

function parseItemRef(text: string): ItemRef {
  const number = NUMBER_REF.exec(text);
  if (number?.[1] !== undefined) {
    return { kind: "number", number: Number(number[1]) };
  }
  if (FULL_ID.test(text)) return { kind: "id", id: text.toLowerCase() };
  const compact = text.replaceAll("-", "").toLowerCase();
  if (ID_PREFIX_REF.test(text) && compact.length >= MIN_PREFIX_LENGTH) {
    return { kind: "prefix", prefix: compact };
  }
  throw usageError(`作業項目の指定を読めません: ${text}`, REF_HINT);
}

// 一覧から探す指定(番号と、ID の先頭)。完全な ID は、一覧を読まずに引く。
type ListRef = Exclude<ItemRef, { readonly kind: "id" }>;

function matches(item: ResolvedItem, ref: ListRef): boolean {
  return ref.kind === "number"
    ? item.number === ref.number
    : item.id.replaceAll("-", "").startsWith(ref.prefix);
}

function describeRef(ref: ItemRef, text: string): string {
  return ref.kind === "number" ? `番号 ${ref.number}` : `ID ${text}`;
}

function candidateLine(item: ResolvedItem): string {
  return `  #${item.number}  ${item.id}  ${truncate(toOneLine(item.title), CANDIDATE_TITLE_WIDTH)}`;
}

// 指された項目の、操作に使う欄。
function pick(item: ResolvedItem): ResolvedItem {
  return {
    id: item.id,
    number: item.number,
    title: item.title,
    status: item.status,
  };
}

/** 作業項目を、利用者が書いた指定から ID に引く道具。 */
export type ItemResolver = {
  /**
   * 番号か ID の先頭から、作業項目を1件に決める。
   *
   * 番号は、未完了の項目から、なければ終わった項目から探す。ID の先頭は、両方から探し、複数に当たれば止まる。
   * 終わった項目は、新しい 1000 件までしか読まない。完全な ID(UUID)で指すと、古い項目も、1件を直に引く。
   * 消した項目は、一覧に出ないので引けない(`afkctl restore` は完全な ID を受ける)。
   *
   * @param text 利用者が書いた指定。
   * @throws {CliError} 指定を読めないとき(2)、見つからないとき、複数に当たったとき(1)。
   */
  readonly resolve: (text: string) => Promise<ResolvedItem>;
};

/**
 * 作業項目の指定を解く道具を作る。一覧は、1回の呼び出しの中で、必要になったときに1度だけ読む。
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

  // 見つからなかったときの失敗。終わった項目を新しい 1000 件までしか読んでいないときは、そのことを添える。
  function notFound(ref: ItemRef, text: string, truncated: boolean) {
    const lines = [
      "一覧は afkctl list（終わった項目は afkctl list --done）で見られます。",
    ];
    if (truncated) {
      lines.push(
        `見つからなかった項目は、終わった項目の新しい ${FINISHED_LIMIT} 件より古いのかもしれません。完全な ID（UUID）で指してください。`,
      );
    }
    return failure(
      `${describeRef(ref, text)} の作業項目は見つかりません。`,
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
      // 番号は一意なので、未完了で見つかれば、終わった項目は読まない。
      if (ref.kind === "prefix" || found.length === 0) {
        const page = await readFinished();
        truncated = page.hasMore;
        found = [...found, ...page.items.filter((item) => matches(item, ref))];
      }
      const [only, ...others] = found;
      if (only === undefined) throw notFound(ref, trimmed, truncated);
      if (others.length > 0) {
        throw failure(
          `${describeRef(ref, trimmed)} に当たる作業項目が ${found.length} 件あります。`,
          `番号か、もっと長い ID で指してください。\n${found.map(candidateLine).join("\n")}`,
        );
      }
      return pick(only);
    },
  };
}

/**
 * 完全な ID の形か。
 *
 * @param text 調べる文字列。
 */
export function isFullId(text: string): boolean {
  return FULL_ID.test(text);
}

/** 項目を指す文字列を、`作業項目の名前` の文にする。 */
export function nameOf(item: {
  readonly number: number;
  readonly title: SafeText;
}): string {
  return `#${item.number} 「${toOneLine(item.title)}」`;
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
      `ID ${wanted} に当たるプロダクトが ${byPrefix.length} 件あります。`,
      `名前か、もっと長い ID で指してください。\n${byPrefix.map((product) => `  ${toOneLine(product.name)}  ${product.id}`).join("\n")}`,
    );
  }
  throw failure(
    `プロダクト「${toOneLine(wanted)}」は見つかりません。`,
    "名前と ID は afkctl products で見られます。プロダクトの登録は画面でします。",
  );
}
