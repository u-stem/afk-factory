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

  test("tell the agent not to write a closing word before a reference", () => {
    expect(instructions).toContain(
      "- コミットのメッセージ、PR のタイトル、PR の本文に、Issue を閉じる語（`close`、`fix`、`resolve` の活用形）の後ろへ、参照（`#12` など）を続けて書かないでください。",
    );
  });
});
