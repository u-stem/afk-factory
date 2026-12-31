import { useCallback, useEffect, useState } from "react";

import {
  type AnswerChoice,
  gateAnswersDraftKey,
  type GateQuestion,
  parseAnswersDraft,
  serializeAnswersDraft,
  startingChoice,
} from "@/client/features/work-items/lib/gate-answers";
import { readStoredDraft, writeStoredDraft } from "@/client/lib/draft-storage";

/**
 * 設計の確認の、問いへの答えの選びを持つ。
 *
 * 変えた選びは、下書きとして localStorage に保存する。ほかのタブで説明を読み直している間に、消えないようにするためである。
 *
 * @param itemId タスクの ID。
 * @param runId 確認を待つ実行の ID。
 * @param questions 図解の問い。
 * @returns `choices` は、問いと同じ順の選び。`choose` は、問いの位置と選びを受け取って替える。`discard` は、承認した後に下書きを消す。
 */
export function useGateAnswers(
  itemId: string,
  runId: string,
  questions: readonly GateQuestion[],
) {
  const key = gateAnswersDraftKey(itemId);
  const [choices, setChoices] = useState<readonly AnswerChoice[]>(() => {
    const draft = readStoredDraft(key, parseAnswersDraft(runId, questions));
    return draft.kind === "draft"
      ? draft.values
      : questions.map(startingChoice);
  });
  useEffect(() => {
    if (questions.length === 0) return;
    writeStoredDraft(key, serializeAnswersDraft(runId, questions, choices));
    // 選びが替わったときだけ書く。問いは、同じ実行の間は変わらない。
  }, [choices]);
  const choose = useCallback((index: number, choice: AnswerChoice) => {
    setChoices((current) =>
      current.map((one, position) => (position === index ? choice : one)),
    );
  }, []);
  const discard = useCallback(() => {
    writeStoredDraft(key, null);
  }, [key]);
  return { choices, choose, discard };
}
