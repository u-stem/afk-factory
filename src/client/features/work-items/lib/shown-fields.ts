import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { FormErrors } from "@/client/features/work-items/lib/form-errors";
import { showsCauseField } from "@/client/features/work-items/lib/work-item-cause";
import { showsPatternField } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { showsRepositoryField } from "@/client/features/work-items/lib/work-item-repository";

/** 条件で出入りする欄を、今出すか。 */
export type ShownFields = Readonly<
  Record<
    | "productId"
    | "repository"
    | "causedBy"
    | "pattern"
    | "recording"
    | "docker"
    | "startAfter",
    boolean
  >
>;

/**
 * タスクの入力の欄のうち、条件で出入りするものを、今出すかを決める。パソコンの欄と、スマホの札が、同じ決め方を使う。
 *
 * どの欄も、エラーがある間は出す。文の行き場をなくさないため。
 *
 * - プロダクト: 生きているプロダクトがあるとき
 * - リポジトリ: 選んだプロダクトのリポジトリが2つ以上のとき。`needsRepositoryChoice` なら、1つでも出す
 * - 原因のタスク: 種別が不具合のとき
 * - 流れ: 選べるパターンが2つ以上の種別で、変えられる間
 * - 録画: 使う側の決めた条件(`showsRecording`)に当たるとき。エラーがあるときに出すことも、その条件が決める
 * - Docker: 使う側の決めた条件(`showsDocker`)に当たるとき
 * - 開始日時: 変えられる間
 */
export function shownFieldsOf({
  kind,
  productId,
  products,
  needsRepositoryChoice,
  patternLocked,
  showsRecording,
  showsDocker,
  startAfterLocked,
  errors,
}: {
  kind: WorkItemKind;
  productId: string | null;
  products: readonly ProductOption[];
  needsRepositoryChoice: boolean;
  patternLocked: boolean;
  showsRecording: boolean;
  showsDocker: boolean;
  startAfterLocked: boolean;
  errors: FormErrors;
}): ShownFields {
  const { fields } = errors;
  return {
    productId: products.length > 0 || fields.productId !== undefined,
    repository:
      showsRepositoryField(productId, products, needsRepositoryChoice) ||
      fields.repository !== undefined,
    causedBy: showsCauseField(kind) || fields.causedBy !== undefined,
    pattern:
      (showsPatternField(kind) && !patternLocked) ||
      fields.pattern !== undefined,
    recording: showsRecording,
    docker: showsDocker || fields.docker !== undefined,
    startAfter: !startAfterLocked || fields.startAfter !== undefined,
  };
}
