import type {
  RepositorySetup,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { setupOf } from "@/client/features/work-items/lib/kind-availability";
import { isEditKind } from "@/client/features/work-items/lib/pickable-kinds";
import type { WorkItemStatus } from "@/shared/api-types";
import { takesStartAfter } from "@/shared/start-after-text";

/**
 * 「録画を残す」の欄を出すかを答える。
 *
 * 録画するのは、画面を変えうる実装の流れの種別(機能、不具合、改善)だけである。
 * 使うリポジトリの設定に、録画のコマンド(`recording`)があると分かっているときだけ出す。
 * 保存したタスクでは、値を変えられる着手待ちと保留の間だけ出す。変えられる状態は、開始日時と同じである(`takesStartAfter`)。
 * 欄にエラーがあれば、条件によらず出す。変えられなくなった後に断られたときに、エラーの文が行き場をなくさないため。
 * 出すかを決めるだけで、入力の値には触れない。隠れている間も、値はそのまま残る。
 *
 * @param item 入力の種別と、選んでいるプロダクトと、実際に使うリポジトリの正式な表記(未定か、決まらなければ null)と、保存したタスクの状態。まだ保存していないタスク(追加のダイアログ)は、状態を省く。
 * @param setups 登録したリポジトリごとの状態。一覧そのものが読めていなければ null。
 * @param error 欄に出しているエラーの文。なければ undefined。
 */
export function showsRecordingField(
  item: {
    readonly kind: WorkItemKind;
    readonly productId: string | null;
    readonly repository: string | null;
    readonly status?: WorkItemStatus;
  },
  setups: readonly RepositorySetup[] | null,
  error: string | undefined,
): boolean {
  if (error !== undefined) return true;
  return (
    isEditKind(item.kind) &&
    (item.status === undefined || takesStartAfter(item.status)) &&
    setupOf(item.productId, item.repository, setups ?? [])?.recording === true
  );
}
