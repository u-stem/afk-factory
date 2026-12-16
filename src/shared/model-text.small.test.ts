import { describe, expect, test } from "bun:test";

import { modelMismatchText, modelsText } from "@/shared/model-text";

describe("modelsText", () => {
  test("writes one model after the heading", () => {
    expect(modelsText(["claude-sonnet-5-5"], false)).toBe(
      "モデル claude-sonnet-5-5",
    );
  });

  test("joins several models with 、 in the order given", () => {
    expect(modelsText(["claude-sonnet-5-5", "claude-haiku-5-5"], false)).toBe(
      "モデル claude-sonnet-5-5、claude-haiku-5-5",
    );
  });

  test("marks the models right after the names when a launch ran on another model than asked", () => {
    expect(modelsText(["claude-sonnet-5-5"], true)).toBe(
      "モデル claude-sonnet-5-5（指定と違うモデル）",
    );
  });
});

describe("modelMismatchText", () => {
  test("names the model that ran after the sentence", () => {
    expect(modelMismatchText(["claude-opus-5-5"])).toBe(
      "指定と違うモデルで動きました: claude-opus-5-5",
    );
  });

  test("joins several models with 、 in the order given", () => {
    expect(modelMismatchText(["claude-opus-5-5", "claude-haiku-5-5"])).toBe(
      "指定と違うモデルで動きました: claude-opus-5-5、claude-haiku-5-5",
    );
  });

  test("is the sentence alone when no model is known", () => {
    expect(modelMismatchText([])).toBe("指定と違うモデルで動きました");
  });
});
