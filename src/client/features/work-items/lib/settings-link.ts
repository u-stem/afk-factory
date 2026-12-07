import type {
  ItemPreparation,
  PauseReason,
  StartBlocker,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/** 印の文から移る、設定の画面の行き先。`repository` は、着いたときにフォーカスを受ける行のリポジトリ。行がなければ null。 */
export type SettingsTarget = {
  readonly productId: string;
  readonly repository: string | null;
};

/** 行き先を決めるのに使う、作業項目の値。 */
export type SettingsTargetItem = {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
  readonly preparation: ItemPreparation | null;
  /** 効いているプロダクトの ID。消したプロダクトなら null。 */
  readonly productId: string | null;
  /** 実際に使うリポジトリ。決まらなければ null。終わった項目は持たない(undefined)。 */
  readonly repository?: string | null | undefined;
  readonly run: {
    readonly pauseReason: PauseReason | null;
    readonly resumeRequested: boolean;
  } | null;
};

// 設定の画面で解く、着手できない理由か。設定の画面のリポジトリの行が、その状態を出している理由だけを数える。
// 設定のファイルの形が正しくないことと、リポジトリを使えないこと(見つからない、owner が違う、push できない、アーカイブ)は、
// リポジトリの単位の理由で、行が同じ文と直し方を出している(docs/ui/products.md の「リポジトリを使えない理由」)。
function resolvedInSettings(item: SettingsTargetItem): boolean {
  switch (item.startBlocker) {
    case "ci_exposure":
    case "config_awaiting_approval":
    case "no_repository":
    case "invalid_config":
    case "owner_outside":
    case "no_push":
    case "archived":
      return true;
    // 一時停止の項目の `not_found` は、別のリポジトリが実行の名前を取ったことでも付く。その理由は、行が出さない。
    case "not_found":
      return item.status === "todo";
    // リポジトリの準備の試みがなければ、行は何も出さない。リポジトリの準備の状況があるときだけ、行を指す。
    case "missing_config":
      return item.preparation !== null;
    case null:
      return (
        item.status === "paused" &&
        item.run?.pauseReason === "ci_exposure" &&
        !item.run.resumeRequested
      );
    default:
      return false;
  }
}

/**
 * 印の文から移る、設定の画面の行き先を決める。
 *
 * 印の文を出す項目(待機中か一時停止)で、プロダクトが決まっていて、設定の画面で解く印のときだけ移れる。
 * 設定の画面で解くのは、CI の判断、設定の案の確認、リポジトリの準備の状況(案作りから PR まで)、プロダクトにリポジトリがないこと、
 * 設定のファイルの形が正しくないこと、リポジトリを使えないこと(見つからない、owner が違う、push できない、アーカイブ)である。
 * 一時停止の理由が `ci_exposure` で、ほかの印がなく、「再開」を押していないときも移れる。印はメモリにだけあり、サーバーを起こし直すと消えるため。
 * 「再開」を押した後は、文が「再開を待っています」になるので、設定へは移らない。
 * プロダクトやリポジトリを選ぶ印(`no_product`、`repository_not_chosen`)は、項目の編集で直すので移らない。
 * 状態の条件は、印の文を出す条件(`run-labels.ts` の `startBlockerText`)と揃える。
 *
 * @param item 作業項目の状態、着手できない理由、リポジトリの準備の状況、効いているプロダクトの ID と使うリポジトリ、今の実行の一時停止の理由と「再開」を押したか。
 * @returns 移る先のプロダクトと、フォーカスを受ける行のリポジトリ。移れなければ null。
 */
export function settingsTarget(
  item: SettingsTargetItem,
): SettingsTarget | null {
  if (item.status !== "todo" && item.status !== "paused") return null;
  if (item.productId === null || !resolvedInSettings(item)) return null;
  return { productId: item.productId, repository: item.repository ?? null };
}
