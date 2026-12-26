// 取り込めなかった理由の語が、画面と、エージェントへの頼みで、同じことを確かめる。
import { expect, test } from "bun:test";

import { imageFailuresText } from "@/client/features/work-items/lib/work-item-images";
import { runImagesPrompt } from "@/server/application/run-work-item-image-prompts";

test.each([
  "too_large",
  "too_many",
  "unsupported_type",
  "not_attachment",
  "not_rendered",
  "fetch_failed",
] as const)("the screen and the agent read the same word for %s", (reason) => {
  const failures = [{ reason, count: 1 }];
  const word = imageFailuresText(failures)?.match(/（(.*)）/)?.[1];

  expect(word).toBeDefined();
  expect(runImagesPrompt({ files: [], missing: failures })).toContain(
    `理由と枚数: ${word}。`,
  );
});
