import type {
  StartBlocker,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/** 印の文から移る、設定の画面の行き先。`repository` は、着いたときにフォーカスを受ける行のリポジトリ。行がなければ null。 */
export type SettingsTarget = {
  readonly productId: string;
  readonly repository: string | null;
};

/** 行き先を決めるのに使う、タスクの値。 */
export type SettingsTargetItem = {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
  /** 効いているプロダクトの ID。消したプロダクトなら null。 */
  readonly productId: string | null;
  /** 実際に使うリポジトリ。決まらなければ null。終わったタスクは持たない(undefined)。 */
  readonly repository?: string | null | undefined;
};

// 設定の画面で解く、着手できない理由か。設定の画面のリポジトリの行が、その状態を出している理由だけを数える。
// 設定のファイルの形が正しくないことと、リポジトリを使えないこと(見つからない、owner が違う、push できない、アーカイブ)は、
// リポジトリの単位の理由で、行が同じ文と直し方を出している(docs/ui/products.md の「リポジトリを使えない理由」)。
// 拡張リポジトリを取り込めないことと、中身が正しくないことも、拡張リポジトリの行が同じ文と直し方を出している(同じ文書の「拡張リポジトリを読めない理由」)。
// 拡張リポジトリを使ってはいけないことは、行が、詳しい理由と直し方を出している。
function resolvedInSettings(item: SettingsTargetItem): boolean {
  switch (item.startBlocker) {
    case "no_repository":
    case "invalid_config":
    case "extension_denied":
    case "extension_unavailable":
    case "extension_invalid":
    case "owner_outside":
    case "no_push":
    case "archived":
      return true;
    // 一時停止のタスクの `not_found` は、別のリポジトリが実行の名前を取ったことでも付く。その理由は、行が出さない。
    case "not_found":
      return item.status === "todo";
    // 行は、設定のファイルがないことと、初期設定で足せることを言う。
    case "missing_config":
      return true;
    default:
      return false;
  }
}

/**
 * 印の文から移る、設定の画面の行き先を決める。
 *
 * 印の文を出すタスク(着手待ちか一時停止)で、プロダクトが決まっていて、設定の画面で解く印のときだけ移れる。
 * 設定の画面で解くのは、設定のファイルがないこと、プロダクトにリポジトリがないこと、
 * 設定のファイルの形が正しくないこと、リポジトリを使えないこと(見つからない、owner が違う、push できない、アーカイブ)、
 * 拡張リポジトリを使ってはいけないこと、取り込めないこと、その中身が正しくないことである。
 * 拡張リポジトリの理由は、行き先のリポジトリの行を持たない(`repository` は null で、着いたときに、どの行にもフォーカスを移さない)。
 * プロダクトやリポジトリを選ぶ印(`no_product`、`repository_not_chosen`)は、タスクの編集で直すので移らない。
 * 状態の条件は、印の文を出す条件(`run-labels.ts` の `startBlockerText`)と揃える。
 *
 * @param item タスクの状態、着手できない理由、効いているプロダクトの ID と使うリポジトリ。
 * @returns 移る先のプロダクトと、フォーカスを受ける行のリポジトリ。移れなければ null。
 */
export function settingsTarget(
  item: SettingsTargetItem,
): SettingsTarget | null {
  if (item.status !== "todo" && item.status !== "paused") return null;
  if (item.productId === null || !resolvedInSettings(item)) return null;
  const forExtension =
    item.startBlocker === "extension_denied" ||
    item.startBlocker === "extension_unavailable" ||
    item.startBlocker === "extension_invalid";
  return {
    productId: item.productId,
    repository: forExtension ? null : (item.repository ?? null),
  };
}
