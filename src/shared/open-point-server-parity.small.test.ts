import { expect, test } from "bun:test";

import { requirementsReportPrompt } from "@/server/application/run-work-item-requirements-prompts";
import { withAnswers } from "@/server/domain/gate-answers";
import { lacksAdvice, readOpenPoint } from "@/shared/open-point";

// サーバーは `shared` を import できないので、点の文に入れる語は、サーバーと画面が別々に持つ。
// 画面が、サーバーの書かせた点と、サーバーが答えを添えた点を読めることを、ここで確かめる(テストはどの層も import できる)。

const POINT = "上限は30日と1年のどちらにするか(30日を勧める)。";

test("reads the answer that the server adds to a point", () => {
  const [answered = ""] = withAnswers(
    [POINT],
    [{ question: "上限は?", points: [POINT], answer: "1年" }],
  );
  expect(readOpenPoint(answered)).toEqual({
    question: "上限は30日と1年のどちらにするか",
    advice: "30日を勧める。",
    answer: "「上限は?」には「1年」",
  });
});

test("knows the example of a point without advice that the agent is shown", () => {
  const examples = [
    ...requirementsReportPrompt(false).matchAll(/例: 「(.+)」\)/g),
  ]
    .map(([, example = ""]) => example)
    .filter(lacksAdvice);
  expect(examples).toHaveLength(1);
});
