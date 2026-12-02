import { describe, expect, test } from "bun:test";
import {
  connectionFailureMessage,
  firstErrorField,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

type Field = "name" | "path";
const ORDER = ["name", "path"] as const satisfies readonly Field[];
type TestError = { readonly field: string; readonly text: string };

function group(errors: readonly TestError[]): FormErrors<Field> {
  return groupFieldErrors(errors, ORDER, (error) => error.text);
}

describe("groupFieldErrors", () => {
  test("puts a field error under its field", () => {
    expect(group([{ field: "path", text: "x" }]).fields).toEqual({
      path: "x",
    });
  });

  test.each([
    ["empty field", ""],
    ["unknown field", "extra"],
  ])(
    "puts an error without a place near the save button (%s)",
    (_case, field) => {
      expect(group([{ field, text: "x" }]).form).toBe("x");
    },
  );

  test("keeps the first error for the same place", () => {
    const errors = group([
      { field: "name", text: "first" },
      { field: "name", text: "second" },
    ]);
    expect(errors.fields.name).toBe("first");
  });

  test("has no error for an empty list", () => {
    expect(group([])).toEqual(NO_ERRORS);
  });
});

describe("firstErrorField", () => {
  test("picks the field highest on the screen", () => {
    const errors: FormErrors<Field> = {
      fields: { path: "x", name: "x" },
      form: undefined,
    };
    expect(firstErrorField(errors, ORDER)).toBe("name");
  });

  test("has no field for an error near the save button", () => {
    const errors: FormErrors<Field> = { ...NO_ERRORS, form: "x" };
    expect(firstErrorField(errors, ORDER)).toBeUndefined();
  });
});

describe("connectionFailureMessage", () => {
  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    expect(connectionFailureMessage(reason)).toBe(expected);
  });
});
