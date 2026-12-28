/**
 * アシスタントの質問への、偽の claude の答えの筋書き。`bun preview` と e2e が使う。
 *
 * 筋書きは、質問の文の言葉で選ぶ。
 * - 「止まるまで」を含む: 文字を出した後、止められるまで待つ。「止める」を確かめるため
 * - 「止まるまで」と「図」を含む: 図を書いた後、止められるまで待つ。答えが届く間は図にしないことを確かめるため
 * - 「#<番号>」を含むか、「このタスク」を含む: タスクを読む道具を引いてから答える
 * - 「通知」を含む: 文書を探す道具と、読む道具を引いてから答える
 * - ほか: 道具を引かずに答える
 */

import type { AssistantTool } from "@/server/domain/assistant-tools";

/** 筋書きの1歩。書きかけの文字か、道具の呼び出し。 */
export type AssistantStep =
  | { readonly text: string }
  | { readonly tool: AssistantTool; readonly input: unknown };

/** 筋書き。`waits` は、答え終わらずに、止められるまで待つか。 */
type AssistantScript = {
  readonly steps: readonly AssistantStep[];
  readonly waits: boolean;
};

// 頼む文(`assistantQuestionPrompt`)で、質問を囲む区切り。
const QUESTION_BLOCK = /<question-([^>\n]+)>\n([\s\S]*?)\n<\/question-\1>/;

const VIEWED_ITEM = /見ている画面: タスクの詳細（AFK-(\d+)）/;

function questionOf(prompt: string): string {
  return QUESTION_BLOCK.exec(prompt)?.[2] ?? "";
}

// 質問が指すタスクの番号。「このタスク」は、見ているタスクである。
function itemNumberOf(prompt: string, question: string): number | undefined {
  const written = /(?:#|AFK-)(\d+)/i.exec(question)?.[1];
  const viewed = question.includes("このタスク")
    ? VIEWED_ITEM.exec(prompt)?.[1]
    : undefined;
  const number = written ?? viewed;
  return number === undefined ? undefined : Number(number);
}

function texts(...parts: readonly string[]): readonly AssistantStep[] {
  return parts.map((text) => ({ text }));
}

function stepsFor(prompt: string, question: string): readonly AssistantStep[] {
  const number = itemNumberOf(prompt, question);
  if (number !== undefined) {
    return [
      ...texts("タスクを", "確かめます。"),
      { tool: "read_work_item", input: { number } },
      ...texts(
        `AFK-${number} は、`,
        "実行が終わるのを待っています。",
        "今することは、ありません。",
        "\n\nSOURCES: ",
        `guide/work-items.md, AFK-${number}`,
      ),
    ];
  }
  if (question.includes("通知")) {
    return [
      { tool: "search_docs", input: { query: "通知" } },
      { tool: "read_doc", input: { id: "reference/notifications.md#通知" } },
      ...texts(
        "通知は、",
        "**設定**の「通知」で",
        "入れられます。",
        "\n\nSOURCES: guide/",
        "notifications.md",
      ),
    ];
  }
  return texts(
    "自動進行を",
    "入れると、",
    "着手待ちのタスクから",
    "順に始まります。",
    "\n\nSOURCES: guide/auto-run.md",
  );
}

/**
 * 頼む文から、答えの筋書きを選ぶ。
 *
 * @param prompt 渡されたプロンプト。
 */
export function assistantSteps(prompt: string): AssistantScript {
  const question = questionOf(prompt);
  if (!question.includes("止まるまで")) {
    return { steps: stepsFor(prompt, question), waits: false };
  }
  return {
    steps: question.includes("図")
      ? texts("```mermaid\nflowchart LR\n", "  A[準備] --> B[実装]\n```\n")
      : texts("考えて", "います。"),
    waits: true,
  };
}

/**
 * 筋書きの答えの全文を作る。本物の `result` と同じく、最後の道具の後に書いた文字だけをつなぐ。
 *
 * @param steps 筋書きの歩み。
 */
export function assistantAnswerText(steps: readonly AssistantStep[]): string {
  const start = steps.findLastIndex((step) => "tool" in step) + 1;
  return steps
    .slice(start)
    .map((step) => ("text" in step ? step.text : ""))
    .join("");
}
