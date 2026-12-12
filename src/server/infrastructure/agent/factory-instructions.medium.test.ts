import { describe, expect, test } from "bun:test";
import { join } from "node:path";

// 本体の指示は、エージェントが毎回読む。作業を止めて問う決まりが、指示に残っていることを確かめる。
// 続きの頼みの文(`continuationPrompt`)と、実装の頼みの文(`implementPrompt`)にも、同じ決まりがある。
const instructions = await Bun.file(
  join(import.meta.dir, "factory-stage", "instructions.md"),
).text();

describe("the instructions of the factory stage", () => {
  test("tell the agent not to commit a guess when only a person can decide", () => {
    expect(instructions).toContain(
      "- 人の判断がないと進められないときは、推測でコミットしないでください。",
    );
  });

  test("tell the agent to end with the question in the last message", () => {
    expect(instructions).toContain(
      "- そのときは、何を決めてほしいかを、最後のメッセージに問いとして書いて終えてください。",
    );
  });

  test("tell the agent to keep the summary short after a commit with nothing to ask or report", () => {
    expect(instructions).toContain(
      "- 変更をコミットし、人に問うことも、伝えるべき問題もないときは、要約を 1〜2 文にしてください。",
    );
  });

  test("tell the agent to leave the details to the text the factory asks for later", () => {
    expect(instructions).toContain(
      "- 詳しい内容は、ファクトリーが後で頼む文（PR の本文など）に書いてください。",
    );
  });

  test("tell the agent not to write a closing word before a reference", () => {
    expect(instructions).toContain(
      "- コミットのメッセージ、PR のタイトル、PR の本文に、Issue を閉じる語（`close`、`fix`、`resolve` の活用形）の後ろへ、参照（`#12` など）を続けて書かないでください。",
    );
  });
});
