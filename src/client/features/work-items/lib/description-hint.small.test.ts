import { expect, test } from "bun:test";

import { descriptionHint } from "@/client/features/work-items/lib/description-hint";
import { ADDABLE_KINDS } from "@/shared/work-item-labels";

test("tells what to write for every kind that can be added", () => {
  const hints = ADDABLE_KINDS.map(descriptionHint);

  expect(hints.filter((hint) => hint === "")).toEqual([]);
});

test("asks for the steps to reproduce a defect", () => {
  expect(descriptionHint("bug")).toStartWith("再現の手順");
});
