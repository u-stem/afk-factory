import { describe, expect, test } from "bun:test";

import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";
import {
  dropRecordingError,
  dropStartAfterError,
  firstErrorField,
  type FormErrors,
  keepUncheckedErrors,
  saveFailureErrors,
  saveFailureMessage,
  splitImageErrors,
  toFormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { describeFieldError } from "@/shared/field-error-text";

describe("splitImageErrors", () => {
  const IMAGES = [{ name: "a.png" }, { name: "b.png" }];

  test("names each refused image and keeps the errors of the fields", () => {
    expect(
      splitImageErrors(
        {
          ok: false,
          reason: "invalid",
          errors: [
            { field: "title", code: "required" },
            { field: "images", index: 1, code: "too_large", max: 5 },
          ],
        },
        IMAGES,
      ),
    ).toMatchObject({
      failure: {
        reason: "invalid",
        errors: [{ field: "title", code: "required" }],
      },
      refusals: [{ name: "b.png", reason: { code: "too_large", max: 5 } }],
    });
  });

  test("calls an image that was not sent by its number", () => {
    const { refusals } = splitImageErrors(
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "images", index: 2, code: "unsupported_type" }],
      },
      IMAGES,
    );

    expect(refusals[0]?.name).toBe("画像3");
  });

  test("passes a failure without errors on", () => {
    const failure = { ok: false, reason: "network" } as const;

    expect(splitImageErrors(failure, IMAGES)).toEqual({
      failure,
      refusals: [],
    });
  });
});

describe("toFormErrors", () => {
  test("puts a field error under its field", () => {
    const errors = toFormErrors([{ field: "title", code: "required" }]);
    expect(errors.fields).toEqual({ title: "入力してください。" });
  });

  test.each<[string, ApiFieldError]>([
    ["empty field", { field: "", code: "invalid_type" }],
    ["unknown field", { field: "extra", code: "invalid_type" }],
  ])(
    "puts an error without a place near the save button (%s)",
    (_case, error) => {
      expect(toFormErrors([error]).form).toBe(describeFieldError(error));
    },
  );

  test("puts a refused return of the choice to the factory under the flow field", () => {
    const error: ApiFieldError = {
      field: "returnPatternToFactory",
      code: "locked",
    };
    expect(toFormErrors([error]).fields).toEqual({
      pattern: describeFieldError(error),
    });
  });

  test("puts a pattern sent together with the return under the flow field", () => {
    const error: ApiFieldError = {
      field: "patternChosenBy",
      code: "invalid_value",
    };
    expect(toFormErrors([error]).fields).toEqual({
      pattern: describeFieldError(error),
    });
  });

  test("puts nothing near the save button for a refused return of the choice", () => {
    expect(
      toFormErrors([{ field: "returnPatternToFactory", code: "invalid_value" }])
        .form,
    ).toBeUndefined();
  });

  test("moves the focus to the flow field for a refused return of the choice", () => {
    expect(
      firstErrorField(
        toFormErrors([
          { field: "returnPatternToFactory", code: "invalid_value" },
        ]),
      ),
    ).toBe("pattern");
  });

  test("keeps the first error for the same place", () => {
    const errors = toFormErrors([
      { field: "title", code: "required" },
      { field: "title", code: "too_long", max: 200 },
    ]);
    expect(errors.fields.title).toBe("入力してください。");
  });

  test("has no error for an empty list", () => {
    expect(toFormErrors([])).toEqual(NO_ERRORS);
  });
});

describe("firstErrorField", () => {
  function errorsWith(overrides: Partial<FormErrors>): FormErrors {
    return { ...NO_ERRORS, ...overrides };
  }

  test("picks the field highest on the screen", () => {
    const errors = errorsWith({ fields: { description: "x", kind: "x" } });
    expect(firstErrorField(errors)).toBe("kind");
  });

  test("puts the product and the repository above the kind", () => {
    const errors = errorsWith({ fields: { kind: "x", repository: "x" } });
    expect(firstErrorField(errors)).toBe("repository");
  });

  test("puts the title above the product", () => {
    const errors = errorsWith({ fields: { productId: "x", title: "x" } });
    expect(firstErrorField(errors)).toBe("title");
  });

  test("has no field for an error near the save button", () => {
    expect(firstErrorField(errorsWith({ form: "x" }))).toBeUndefined();
  });

  test("puts the product between the title and the kind", () => {
    const errors = toFormErrors([
      { field: "kind", code: "invalid_value" },
      { field: "productId", code: "invalid_value" },
    ]);

    expect(firstErrorField(errors)).toBe("productId");
  });

  test("puts the repository between the product and the kind", () => {
    const errors = toFormErrors([
      { field: "kind", code: "invalid_value" },
      { field: "repository", code: "invalid_value" },
    ]);

    expect(firstErrorField(errors)).toBe("repository");
  });

  test("puts the cause below the kind", () => {
    const errors = errorsWith({ fields: { causedBy: "x", kind: "x" } });
    expect(firstErrorField(errors)).toBe("kind");
  });

  test("puts the cause above the flow", () => {
    const errors = errorsWith({ fields: { pattern: "x", causedBy: "x" } });
    expect(firstErrorField(errors)).toBe("causedBy");
  });

  test("puts the flow above the description", () => {
    const errors = errorsWith({ fields: { description: "x", pattern: "x" } });
    expect(firstErrorField(errors)).toBe("pattern");
  });
});

describe("the start time in the errors", () => {
  test("is below the description", () => {
    expect(
      firstErrorField({
        fields: { startAfter: "a", description: "b" },
        form: undefined,
      }),
    ).toBe("description");
  });

  test("takes the refusal of the server under its field", () => {
    const error = { field: "startAfter", code: "invalid_value" } as const;

    expect(toFormErrors([error])).toEqual({
      fields: { startAfter: describeFieldError(error) },
      form: undefined,
    });
  });

  test("goes away when the start time changes, and the others stay", () => {
    expect(
      dropStartAfterError({
        fields: { title: "a", startAfter: "b" },
        form: "c",
      }),
    ).toEqual({ fields: { title: "a" }, form: "c" });
  });
});

describe("the recording choice in the errors", () => {
  test("is between the description and the start time", () => {
    const fields = { startAfter: "a", recording: "b" };

    expect(firstErrorField({ fields, form: undefined })).toBe("recording");
    expect(
      firstErrorField({
        fields: { ...fields, description: "c" },
        form: undefined,
      }),
    ).toBe("description");
  });

  test("takes the refusal of the server under its field", () => {
    const error = { field: "recording", code: "locked" } as const;

    expect(toFormErrors([error])).toEqual({
      fields: { recording: describeFieldError(error) },
      form: undefined,
    });
  });

  test("goes away when the choice changes, and the others stay", () => {
    expect(
      dropRecordingError({ fields: { title: "a", recording: "b" }, form: "c" }),
    ).toEqual({ fields: { title: "a" }, form: "c" });
  });
});

describe("keepUncheckedErrors", () => {
  test("keeps the error of the recording choice, which the check does not see", () => {
    expect(
      keepUncheckedErrors({
        fields: { title: "a", recording: "b" },
        form: "c",
      }),
    ).toEqual({ fields: { recording: "b" }, form: undefined });
  });

  test("keeps only the error of the start time, which the check does not see", () => {
    expect(
      keepUncheckedErrors({
        fields: { title: "a", startAfter: "b" },
        form: "c",
      }),
    ).toEqual({ fields: { startAfter: "b" }, form: undefined });
  });

  test("has no error when the start time has none", () => {
    expect(keepUncheckedErrors({ fields: { title: "a" }, form: "c" })).toEqual(
      NO_ERRORS,
    );
  });
});

describe("saveFailureMessage", () => {
  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
    ["not_found", "このタスクは見つかりません。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    expect(saveFailureMessage(reason)).toBe(expected);
  });
});

describe("saveFailureErrors", () => {
  test("puts the errors of invalid input under their fields", () => {
    const errors = saveFailureErrors({
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    });
    expect(errors).toEqual({
      fields: { title: "入力してください。" },
      form: undefined,
    });
  });

  test.each(["network", "server", "not_found"] as const)(
    "puts a failure without a field near the save button (%s)",
    (reason) => {
      expect(saveFailureErrors({ reason })).toEqual({
        fields: {},
        form: saveFailureMessage(reason),
      });
    },
  );
});
