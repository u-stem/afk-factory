import { describe, expect, test } from "bun:test";

import {
  approvalFailureErrors,
  approvalFieldOrder,
  checkField,
  firstApprovalErrorField,
  rowField,
} from "@/client/lib/approval-errors";
import type { ApprovalFormValues } from "@/client/lib/approval-form";
import { approvalFailureMessage } from "@/client/lib/approval-text";
import type { ApprovalFieldError } from "@/shared/api-types";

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
  claudeMd: false,
};

function text(reason: Parameters<typeof approvalFailureMessage>[0]) {
  return approvalFailureMessage(reason, "gone");
}

function invalid(error: ApprovalFieldError) {
  return { ok: false, reason: "invalid", errors: [error] } as const;
}

function onField(field: string) {
  return invalid({ field, code: "invalid_type" });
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
      Object.keys(approvalFailureErrors(onField(field), VALUES, text).fields),
    ).toEqual([expected]);
  });

  test.each([
    ["a setup command", "setup.0", rowField("setup", "s1")],
    ["a check name", "checks.0.name", checkField("c1", "name")],
    ["a check command", "checks.1.run", checkField("c2", "run")],
    ["the checks list", "checks", "checks"],
  ])(
    "puts an error directly under the body on %s (work item setup)",
    (_case, field, expected) => {
      expect(
        Object.keys(approvalFailureErrors(onField(field), VALUES, text).fields),
      ).toEqual([expected]);
    },
  );

  test.each([
    ["stale", "設定の案の状態が変わりました。もう一度確かめてください。"],
    ["not_found", "gone"],
  ] as const)("puts a %s failure near the save button", (reason, message) => {
    expect(approvalFailureErrors({ ok: false, reason }, VALUES, text)).toEqual({
      fields: {},
      form: message,
    });
  });

  test.each<[string, ApprovalFieldError, string]>([
    [
      "an empty field",
      { field: "config.setup.0", code: "required" },
      "入力してください。",
    ],
    [
      "a long field",
      { field: "config.setup.0", code: "too_long", max: 200 },
      "200文字以内で入力してください。",
    ],
    [
      "a long list",
      { field: "config.setup", code: "too_many", max: 10 },
      "10 件までにしてください。",
    ],
    [
      "a short list",
      { field: "config.checks", code: "too_few", min: 1 },
      "1 件以上足してください。",
    ],
    [
      "a command with characters it cannot hold",
      { field: "config.setup.0", code: "invalid_command" },
      "英数字、記号、空白だけで、1行に書いてください。",
    ],
    [
      "a path with characters it cannot hold",
      { field: "config.protectedPaths.0", code: "invalid_path" },
      "改行などの制御文字は使えません。",
    ],
    [
      "a check name with characters it cannot hold",
      { field: "config.checks.0.name", code: "invalid_name" },
      "英数字と、. _ - の記号だけで書いてください。",
    ],
    [
      "a check name used twice",
      { field: "config.checks.1.name", code: "duplicate_name" },
      "ほかの検証と同じ名前です。",
    ],
    [
      "a value of another shape",
      { field: "config.prTemplate", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("describes %s", (_case, error, expected) => {
    expect(
      Object.values(approvalFailureErrors(invalid(error), VALUES, text).fields),
    ).toEqual([expected]);
  });

  test.each([
    ["the whole config", "config"],
    ["a whole check", "config.checks.0"],
    ["a row that was not sent", "config.setup.5"],
    ["a row without a number", "config.setup.first"],
    ["inside a setup command", "config.setup.0.run"],
    ["inside the template", "config.prTemplate.0"],
    ["inside a check name", "config.checks.0.name.x"],
    ["the shown attempt", "version"],
  ])("puts an error on %s near the save button", (_case, field) => {
    expect(approvalFailureErrors(onField(field), VALUES, text)).toEqual({
      fields: {},
      form: "送った値を、サーバーが受け付けませんでした。もう一度お試しください。",
    });
  });

  test("puts the CLAUDE.md error near the save button with its own text", () => {
    expect(
      approvalFailureErrors(
        invalid({ field: "claudeMd", code: "not_in_draft" }),
        VALUES,
        text,
      ),
    ).toEqual({
      fields: {},
      form: "この案には、足せる CLAUDE.md がありません。",
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)("puts a %s failure near the save button", (reason, message) => {
    expect(approvalFailureErrors({ ok: false, reason }, VALUES, text)).toEqual({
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
      text,
    );

    expect(firstApprovalErrorField(errors, VALUES)).toBe(
      checkField("c2", "run"),
    );
  });

  test("skips the error of a row removed since", () => {
    const errors = approvalFailureErrors(
      onField("config.setup.0"),
      VALUES,
      text,
    );
    const current = { ...VALUES, setup: VALUES.setup.slice(1) };

    expect(firstApprovalErrorField(errors, current)).toBeUndefined();
  });
});
