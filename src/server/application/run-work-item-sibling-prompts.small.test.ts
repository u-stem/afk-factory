import { describe, expect, test } from "bun:test";

import {
  combinedChangesLines,
  combinedChangesParts,
} from "@/server/application/run-work-item-sibling-prompts";
import type { CombinedChanges } from "@/server/application/run-work-item-siblings";

const COMBINED: CombinedChanges = {
  siblings: [
    {
      order: 1,
      title: "Add the box",
      file: "/runs/1.patch",
      lines: 12,
      hiddenCharacters: 0,
    },
    { order: 3, title: "Hide it", missing: "canceled" },
  ],
  criteria: [{ text: "The list narrows", order: 3 }],
  impact: "The feed uses the same list.",
  nameUses: {
    names: [
      { name: "isReady", places: [{ path: "src/b.ts", line: 7 }], more: 0 },
    ],
    omitted: [],
  },
};
const BARE: CombinedChanges = {
  ...COMBINED,
  criteria: [],
  impact: "",
  nameUses: null,
};

describe("combinedChangesParts", () => {
  test("names the file or the reason of every other child, in one line each", () => {
    expect(combinedChangesParts(COMBINED)).toEqual([
      {
        label: "sibling-changes",
        text: "1番目「Add the box」: /runs/1.patch (12行)\n3番目「Hide it」: 中止したので、変更は渡しません",
      },
      { label: "parent-criteria", text: "3番目のサブタスク: The list narrows" },
      { label: "parent-impact", text: "The feed uses the same list." },
      { label: "sibling-name-uses", text: "isReady: src/b.ts:7" },
    ]);
  });

  test("leaves out the criteria, the impact and the uses when there are none", () => {
    expect(combinedChangesParts(BARE).map(({ label }) => label)).toEqual([
      "sibling-changes",
    ]);
  });

  test("has nothing for a child that is not the last", () => {
    expect(combinedChangesParts(null)).toEqual([]);
  });
});

describe("combinedChangesLines", () => {
  test.each([
    ["<sibling-changes-n1>"],
    ["<parent-criteria-n1>"],
    ["<parent-impact-n1>"],
    ["<sibling-name-uses-n1>"],
    ["確かめていないこととして、何番目のサブタスクかを書いてください。"],
  ])("tells the review about %s", (text) => {
    expect(combinedChangesLines(COMBINED, "n1").join("")).toContain(text);
  });

  test.each([["parent-criteria-"], ["parent-impact"], ["sibling-name-uses"]])(
    "does not point at %s when it is not handed",
    (label) => {
      expect(combinedChangesLines(BARE, "n1").join("")).not.toContain(label);
    },
  );

  test("says nothing to a child that is not the last", () => {
    expect(combinedChangesLines(null, "n1")).toEqual([]);
  });
});
