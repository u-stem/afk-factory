import { describe, expect, test } from "bun:test";

import { investigationPrompt } from "@/server/application/run-work-item-investigation-prompts";

describe("investigationPrompt", () => {
  // 調査の実行は、終わった後にファクトリーが検証を流さないので、検証のことは伝えない。
  test("does not tell the agent about the checks that the factory runs", () => {
    const prompt = investigationPrompt(
      { title: "Why is it slow?", description: "Find out." },
      () => "n1",
    );

    expect(prompt).not.toContain("すべての検証を流すのは、ファクトリーです");
  });
});
