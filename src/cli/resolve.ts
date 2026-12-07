import type { AfkApi, Product } from "@/cli/client";
import { failure, usageError } from "@/cli/errors";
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
  "番号（16 や #16）か、ID の先頭 4 文字以上（0192ce07 など）で書いてください。番号は afkctl list で分かります。";

type ItemRef =
  | { readonly kind: "number"; readonly number: number }
  | { readonly kind: "prefix"; readonly prefix: string };

function parseItemRef(text: string): ItemRef {
  const number = NUMBER_REF.exec(text);
  if (number?.[1] !== undefined) {
    return { kind: "number", number: Number(number[1]) };
  }
  const compact = text.replaceAll("-", "").toLowerCase();
  if (ID_PREFIX_REF.test(text) && compact.length >= MIN_PREFIX_LENGTH) {
    return { kind: "prefix", prefix: compact };
  }
  throw usageError(`作業項目の指定を読めません: ${text}`, REF_HINT);
}

function matches(item: WorkItemSummary, ref: ItemRef): boolean {
  return ref.kind === "number"
    ? item.number === ref.number
    : item.id.replaceAll("-", "").startsWith(ref.prefix);
}

function describeRef(ref: ItemRef, text: string): string {
  return ref.kind === "number" ? `番号 ${ref.number}` : `ID ${text}`;
}

function candidateLine(item: WorkItemSummary): string {
  return `  #${item.number}  ${item.id}  ${truncate(toOneLine(item.title), CANDIDATE_TITLE_WIDTH)}`;
}

/** 作業項目を、利用者が書いた指定から ID に引く道具。 */
export type ItemResolver = {
  /**
   * 番号か ID の先頭から、作業項目を1件に決める。
   *
   * 番号は、未完了の項目から、なければ終わった項目から探す。ID の先頭は、両方から探し、複数に当たれば止まる。
   * 消した項目は、一覧に出ないので引けない(`afkctl restore` は完全な ID を受ける)。
   *
   * @param text 利用者が書いた指定。
   * @throws {CliError} 指定を読めないとき(2)、見つからないとき、複数に当たったとき(1)。
   */
  readonly resolve: (text: string) => Promise<WorkItemSummary>;
};

/**
 * 作業項目の指定を解く道具を作る。一覧は、1回の呼び出しの中で、必要になったときに1度だけ読む。
 *
 * @param api 一覧を読む操作。
 */
export function createItemResolver(
  api: Pick<AfkApi, "listWorkItems" | "listFinishedWorkItems">,
): ItemResolver {
  let unfinished: Promise<readonly WorkItemSummary[]> | undefined;
  let finished: Promise<readonly WorkItemSummary[]> | undefined;
  const readUnfinished = () =>
    (unfinished ??= api.listWorkItems().then((list) => list.items));
  const readFinished = () =>
    (finished ??= api
      .listFinishedWorkItems({ limit: FINISHED_LIMIT, productId: undefined })
      .then((page) => page.items));

  return {
    async resolve(text) {
      const trimmed = text.trim();
      const ref = parseItemRef(trimmed);
      let found = (await readUnfinished()).filter((item) => matches(item, ref));
      // 番号は一意なので、未完了で見つかれば、終わった項目は読まない。
      if (ref.kind === "prefix" || found.length === 0) {
        found = [
          ...found,
          ...(await readFinished()).filter((item) => matches(item, ref)),
        ];
      }
      const [only, ...others] = found;
      if (only === undefined) {
        throw failure(
          `${describeRef(ref, trimmed)} の作業項目は見つかりません。`,
          "一覧は afkctl list（終わった項目は afkctl list --done）で見られます。",
        );
      }
      if (others.length > 0) {
        throw failure(
          `${describeRef(ref, trimmed)} に当たる作業項目が ${found.length} 件あります。`,
          `番号か、もっと長い ID で指してください。\n${found.map(candidateLine).join("\n")}`,
        );
      }
      return only;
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
  readonly title: string;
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
  products: readonly Product[],
  text: string,
): Product {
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
      `名前か、もっと長い ID で指してください。\n${byPrefix.map((product) => `  ${product.name}  ${product.id}`).join("\n")}`,
    );
  }
  throw failure(
    `プロダクト「${toOneLine(wanted)}」は見つかりません。`,
    "名前と ID は afkctl products で見られます。プロダクトの登録は画面でします。",
  );
}
