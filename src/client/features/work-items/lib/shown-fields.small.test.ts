import { describe, expect, test } from "bun:test";

import {
  type ShownFields,
  shownFieldsOf,
} from "@/client/features/work-items/lib/shown-fields";
import { NO_ERRORS } from "@/client/lib/form-errors";

type Input = Parameters<typeof shownFieldsOf>[0];

const ONE = { id: "p1", name: "ストア", repositories: ["acme/web"] };
const TWO = { ...ONE, repositories: ["acme/api", "acme/web"] };

// 追加のダイアログを開いたところ。プロダクトが1つあり、録画のコマンドはない。
const OPENED: Input = {
  kind: "feature",
  productId: "p1",
  products: [ONE],
  needsRepositoryChoice: false,
  patternLocked: false,
  showsRecording: false,
  showsDocker: false,
  startAfterLocked: false,
  errors: NO_ERRORS,
};

const NONE: Input = {
  ...OPENED,
  kind: "investigation",
  productId: null,
  products: [],
  startAfterLocked: true,
};

function namesOf(shown: ShownFields): string[] {
  return Object.entries(shown).flatMap(([name, on]) => (on ? [name] : []));
}

describe("shownFieldsOf", () => {
  test.each<[string, Partial<Input>, string[]]>([
    ["one repository", {}, ["productId", "pattern", "startAfter"]],
    [
      "two repositories",
      { products: [TWO] },
      ["productId", "repository", "pattern", "startAfter"],
    ],
    [
      "a repository that was removed",
      { needsRepositoryChoice: true },
      ["productId", "repository", "pattern", "startAfter"],
    ],
    [
      "a defect",
      { kind: "bug" },
      ["productId", "causedBy", "pattern", "startAfter"],
    ],
    [
      "an investigation",
      { kind: "investigation" },
      ["productId", "startAfter"],
    ],
    ["a started item", { patternLocked: true }, ["productId", "startAfter"]],
    [
      "a repository that records",
      { showsRecording: true },
      ["productId", "pattern", "recording", "startAfter"],
    ],
    [
      "a setup that offers Docker",
      { kind: "setup", showsDocker: true },
      ["productId", "docker", "startAfter"],
    ],
  ])("shows the fields for %s", (_case, input, expected) => {
    expect(namesOf(shownFieldsOf({ ...OPENED, ...input }))).toEqual(expected);
  });

  test("shows no field when nothing can be chosen", () => {
    expect(namesOf(shownFieldsOf(NONE))).toEqual([]);
  });

  test.each([
    "productId",
    "repository",
    "causedBy",
    "pattern",
    "startAfter",
  ] as const)("keeps a field while it has an error (%s)", (field) => {
    const errors = { ...NO_ERRORS, fields: { [field]: "断りました。" } };

    expect(namesOf(shownFieldsOf({ ...NONE, errors }))).toEqual([field]);
  });
});
