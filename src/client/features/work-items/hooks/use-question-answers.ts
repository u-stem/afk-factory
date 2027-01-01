import { useCallback, useEffect, useState } from "react";

import {
  parseAnswersDraft,
  serializeAnswersDraft,
} from "@/client/features/work-items/lib/question-answers";
import { readStoredDraft, writeStoredDraft } from "@/client/lib/draft-storage";
import {
  type AnswerChoice,
  type Question,
  startingChoice,
} from "@/shared/question-answers";

// 選びと、それがどの問いへのものか。
type Held = {
  readonly version: string;
  readonly choices: readonly AnswerChoice[];
};

/**
 * 人が答える問いの、答えの選びを持つ。
 *
 * 変えた選びは、下書きとして localStorage に保存する。ほかのタブで説明を読み直している間に、消えないようにするためである。
 * 画面を開いたまま、問いが替わることがある(設計のやり直し、モックアップの直し、次の止まり)。前の問いへの選びが、新しい問いの答えにならないよう、読み直す。
 *
 * @param input `key` は、下書きを置く localStorage のキー。`scope` は、問いの持ち主(`serializeAnswersDraft`)。`version` は、問いが替わったかを見分ける値で、同じ間は、問いは変わらない。`questions` は、問い。
 * @returns `choices` は、問いと同じ順の選び。`choose` は、問いの位置と選びを受け取って替える。`discard` は、送った後に下書きを消す。
 */
export function useQuestionAnswers({
  key,
  scope,
  version,
  questions,
}: {
  readonly key: string;
  readonly scope: string;
  readonly version: string;
  readonly questions: readonly Question[];
}) {
  const read = (): Held => {
    const draft = readStoredDraft(key, parseAnswersDraft(scope, questions));
    return {
      version,
      choices:
        draft.kind === "draft" ? draft.values : questions.map(startingChoice),
    };
  };
  const [held, setHeld] = useState(read);
  // effect で直すと、前の選びのまま1回描かれるので、描く間に替える。
  const current = held.version === version ? held : read();
  if (current !== held) setHeld(current);
  const { choices } = current;
  useEffect(() => {
    if (questions.length === 0) return;
    writeStoredDraft(key, serializeAnswersDraft(scope, questions, choices));
    // 選びが替わったときだけ書く。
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
