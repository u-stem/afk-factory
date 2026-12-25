import { describe, expect, test } from "bun:test";

import {
  KNOWN_TOOLS,
  toolKindOf,
} from "@/client/features/work-items/lib/work-log";
import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";
import { REPLYING_LAUNCH } from "@/server/domain/work-log";
import { SUMMARIZED_TOOLS } from "@/server/domain/work-log-summary";
import { launchLabelOf } from "@/shared/launch-label";

// 作業ログの道具の名前の表は、2つの層に分かれている。
// 要約に使う入力の項目は、サーバーの `SUMMARY_FIELDS` に、先頭の印を選ぶ種類は、画面の `TOOL_KINDS` にある。
// どちらかに道具を足して、もう一方を忘れると、要約があるのに印が汎用になる、またはその逆になる。
// 層をまたいで両方を読めるのは、この `src/` の直下のテストだけなので、ここで名前を突き合わせる。
describe("the tool tables of the work log", () => {
  test("give every tool of the summary table a kind", () => {
    expect(
      SUMMARIZED_TOOLS.filter((name) => !KNOWN_TOOLS.includes(name)),
    ).toEqual([]);
  });

  test("give every tool of the kind table a summary", () => {
    expect(
      KNOWN_TOOLS.filter((name) => !SUMMARIZED_TOOLS.includes(name)),
    ).toEqual([]);
  });

  test("agree on the name of the tool that submits the answer", () => {
    expect(toolKindOf(STRUCTURED_OUTPUT_TOOL)).toBe("submit");
  });
});

// 答えを書く起動の名前は、サーバーの `REPLYING_LAUNCH` が書き、共有の `launchLabelOf` が読む。
// 共有のコードは、サーバーの値を import できないので、同じ文字を持つ。ここで突き合わせる。
describe("the name of the launch that writes the replies", () => {
  test("is titled 回答 by the screen", () => {
    expect(launchLabelOf(REPLYING_LAUNCH, "feature")).toBe("回答");
  });
});
