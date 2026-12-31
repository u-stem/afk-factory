import { changeRequestDraftKey } from "@/client/features/work-items/lib/change-request-form";
import { editDraftKey } from "@/client/features/work-items/lib/edit-form";
import { inputNoteDraftKey } from "@/client/features/work-items/lib/input-request";
import {
  gateAnswersDraftKey,
  inputAnswersDraftKey,
} from "@/client/features/work-items/lib/question-answers";

/**
 * タスクが持つ下書きの、localStorage のキーを全部返す。
 *
 * タスクを消すときに取り出し、戻したときに書き戻す下書きは、ここに並べたものである。
 * 下書きを持つ入力を足したら、ここに足す。足さないと、消して戻したときに、その下書きだけが失われる。
 *
 * @param id タスクの ID。
 * @returns キー。編集の下書きと、修正依頼の下書きと、入力待ちの補足の下書きと、設計の確認と入力待ちの答えの下書き。
 */
export function itemDraftKeys(id: string): readonly string[] {
  return [
    editDraftKey(id),
    changeRequestDraftKey(id),
    inputNoteDraftKey(id),
    gateAnswersDraftKey(id),
    inputAnswersDraftKey(id),
  ];
}
