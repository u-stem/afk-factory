import { describe, expect, test } from "bun:test";

import {
  approvalFailureErrors,
  approvalFieldOrder,
  checkField,
  firstApprovalErrorField,
  rowField,
} from "@/client/features/products/lib/approval-errors";
import type { ApprovalFormValues } from "@/client/features/products/lib/approval-form";

const VALUES: ApprovalFormValues = {
  setup: [
    { id: "s1", run: "bun install" },
    { id: "s2", run: "  " },
  ],
  checks: [
    { id: "c1", name: "test", run: "bun test" },
    { id: "c2", name: "test", run: "" },
  ],
  prTemplate: "t.md",
  protectedPaths: [{ id: "p1", path: "" }],
};

const EMPTY_LISTS: ApprovalFormValues = {
  setup: [],
  checks: [],
  prTemplate: "",
  protectedPaths: [],
};

function invalid(
  field: string,
  code: "invalid_type" | "duplicate_name" = "invalid_type",
) {
  return { ok: false, reason: "invalid", errors: [{ field, code }] } as const;
}

describe("approvalFieldOrder", () => {
  test("lists the fields from the top of the dialog", () => {
    expect(approvalFieldOrder(VALUES)).toEqual([
      "setup.s1",
      "setup.s2",
      "setup",
      "checks.c1.name",
      "checks.c1.run",
      "checks.c2.name",
      "checks.c2.run",
      "checks",
      "prTemplate",
      "protectedPaths.p1",
      "protectedPaths",
    ]);
  });
});

describe("approvalFailureErrors", () => {
  test.each([
    ["a setup command", "config.setup.0", rowField("setup", "s1")],
    ["a check name", "config.checks.0.name", checkField("c1", "name")],
    ["a check command", "config.checks.0.run", checkField("c1", "run")],
    ["the template", "config.prTemplate", "prTemplate"],
    [
      "a protected path",
      "config.protectedPaths.0",
      rowField("protectedPaths", "p1"),
    ],
    ["the setup list", "config.setup", "setup"],
    ["the checks list", "config.checks", "checks"],
    ["the paths list", "config.protectedPaths", "protectedPaths"],
  ])("puts the error on %s", (_case, field, expected) => {
    expect(
      Object.keys(approvalFailureErrors(invalid(field), VALUES).fields),
    ).toEqual([expected]);
  });

  test.each([
    ["a filled command", "config.setup.0", "入力の形式が正しくありません。"],
    ["a blank command", "config.setup.1", "入力してください。"],
    ["an empty check command", "config.checks.1.run", "入力してください。"],
    [
      "a filled check name",
      "config.checks.0.name",
      "入力の形式が正しくありません。",
    ],
    ["an empty path", "config.protectedPaths.0", "入力してください。"],
    ["the template", "config.prTemplate", "入力の形式が正しくありません。"],
    ["a list with rows", "config.setup", "数が多すぎます。減らしてください。"],
  ])("describes the error on %s", (_case, field, expected) => {
    expect(
      Object.values(approvalFailureErrors(invalid(field), VALUES).fields),
    ).toEqual([expected]);
  });

  test("asks for a row on an empty list", () => {
    expect(
      approvalFailureErrors(invalid("config.checks"), EMPTY_LISTS).fields,
    ).toEqual({ checks: "1 つ以上足してください。" });
  });

  test("describes a check name used twice", () => {
    expect(
      approvalFailureErrors(
        invalid("config.checks.1.name", "duplicate_name"),
        VALUES,
      ).fields,
    ).toEqual({ [checkField("c2", "name")]: "ほかの検証と同じ名前です。" });
  });

  test.each([
    ["the whole config", "config"],
    ["a whole check", "config.checks.0"],
    ["a row that was not sent", "config.setup.5"],
    ["a row without a number", "config.setup.first"],
    ["inside a setup command", "config.setup.0.run"],
    ["inside the template", "config.prTemplate.0"],
    ["the shown attempt", "version"],
  ])("puts an error on %s near the save button", (_case, field) => {
    expect(approvalFailureErrors(invalid(field), VALUES)).toEqual({
      fields: {},
      form: "送った値を、サーバーが受け付けませんでした。もう一度お試しください。",
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)("puts a %s failure near the save button", (reason, message) => {
    expect(approvalFailureErrors({ ok: false, reason }, VALUES)).toEqual({
      fields: {},
      form: message,
    });
  });
});

describe("firstApprovalErrorField", () => {
  test("picks the highest field with an error", () => {
    const errors = approvalFailureErrors(
      {
        ok: false,
        reason: "invalid",
        errors: [
          { field: "config.prTemplate", code: "invalid_type" },
          { field: "config.checks.1.run", code: "invalid_type" },
        ],
      },
      VALUES,
    );

    expect(firstApprovalErrorField(errors, VALUES)).toBe(
      checkField("c2", "run"),
    );
  });

  test("skips the error of a row removed since", () => {
    const errors = approvalFailureErrors(invalid("config.setup.0"), VALUES);
    const current = { ...VALUES, setup: VALUES.setup.slice(1) };

    expect(firstApprovalErrorField(errors, current)).toBeUndefined();
  });
});
