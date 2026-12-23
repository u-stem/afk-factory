import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { CauseChoice } from "@/client/features/work-items/lib/work-item-cause";
import type { FlowPattern } from "@/shared/flow-pattern";

/**
 * 作業項目の入力のダイアログの入力。追加と編集で同じ項目を持つ。
 *
 * `causedBy` は、選んだ原因の項目。種別が不具合のときだけ欄に出し、保存に送る(`causeIdToSend`)。
 * 種別を不具合以外にして欄が隠れても、選びは残す。不具合に戻したときに、選び直さなくてよいため。
 * `pattern` は、選んだパターン。種別の既定を選んだときと、選んでいないときは null。
 * 選べない種別(初期設定、調査)にして欄が隠れても、選びは残す。保存には、選べる種別のときだけ送る(`patternOfKind`)。
 * `factoryChooses` は、「ファクトリーに任せる」が入っているか。入っている間、保存は `pattern` を送らない。
 * `startAfter` は、開始日時の値(`startAfterInputOf`)。この端末の時間帯で書き、付けていなければ空の文字列。
 * `recording` は、「録画を残す」が入っているか。欄を出さない間も、値は残し、そのまま保存に送る。
 */
export type WorkItemFormValues = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
  readonly causedBy: CauseChoice | null;
  readonly pattern: FlowPattern | null;
  readonly factoryChooses: boolean;
  readonly startAfter: string;
  readonly recording: boolean;
};
