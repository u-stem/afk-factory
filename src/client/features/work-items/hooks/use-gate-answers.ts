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

// 選びと、それがどの設計の問いへのものか。
type Held = {
  readonly asked: string;
  readonly choices: readonly AnswerChoice[];
};

/**
 * 設計の確認の、問いへの答えの選びを持つ。
 *
 * 変えた選びは、下書きとして localStorage に保存する。ほかのタブで説明を読み直している間に、消えないようにするためである。
 * 画面を開いたまま、設計がやり直されるか、モックアップが直されると、問いが替わる。前の問いへの選びが、新しい問いの答えにならないよう、読み直す。
 *
 * @param itemId タスクの ID。
 * @param runId 確認を待つ実行の ID。
 * @param digest 画面が見せている設計の指紋。
 * @param questions 図解の問い。
 * @returns `choices` は、問いと同じ順の選び。`choose` は、問いの位置と選びを受け取って替える。`discard` は、承認した後に下書きを消す。
 */
export function useGateAnswers(
  itemId: string,
  runId: string,
  digest: string,
  questions: readonly GateQuestion[],
) {
  const key = gateAnswersDraftKey(itemId);
  const asked = `${runId} ${digest}`;
  const read = (): Held => {
    const draft = readStoredDraft(key, parseAnswersDraft(runId, questions));
    return {
      asked,
      choices:
        draft.kind === "draft" ? draft.values : questions.map(startingChoice),
    };
  };
  const [held, setHeld] = useState(read);
  // effect で直すと、前の選びのまま1回描かれるので、描く間に替える。
  const current = held.asked === asked ? held : read();
  if (current !== held) setHeld(current);
  const { choices } = current;
  useEffect(() => {
    if (questions.length === 0) return;
    writeStoredDraft(key, serializeAnswersDraft(runId, questions, choices));
    // 選びが替わったときだけ書く。問いは、同じ指紋の間は変わらない。
  }, [choices]);
  const choose = useCallback((index: number, choice: AnswerChoice) => {
    setHeld((now) => ({
      ...now,
      choices: now.choices.map((one, position) =>
        position === index ? choice : one,
      ),
    }));
  }, []);
  const discard = useCallback(() => {
    writeStoredDraft(key, null);
  }, [key]);
  return { choices, choose, discard };
}
