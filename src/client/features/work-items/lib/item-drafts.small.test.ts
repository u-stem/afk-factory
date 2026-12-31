import { describe, expect, test } from "bun:test";

import { changeRequestDraftKey } from "@/client/features/work-items/lib/change-request-form";
import { editDraftKey } from "@/client/features/work-items/lib/edit-form";
import { inputNoteDraftKey } from "@/client/features/work-items/lib/input-request";
import { itemDraftKeys } from "@/client/features/work-items/lib/item-drafts";
import {
  gateAnswersDraftKey,
  inputAnswersDraftKey,
} from "@/client/features/work-items/lib/question-answers";

describe("itemDraftKeys", () => {
  test("includes the key of the edit draft", () => {
    expect(itemDraftKeys("item-1")).toContain(editDraftKey("item-1"));
  });

  test("includes the key of the change request draft", () => {
    expect(itemDraftKeys("item-1")).toContain(changeRequestDraftKey("item-1"));
  });

  test("includes the key of the note for a stop that waits for input", () => {
    expect(itemDraftKeys("item-1")).toContain(inputNoteDraftKey("item-1"));
  });

  test("includes the key of the answers to the questions of a design", () => {
    expect(itemDraftKeys("item-1")).toContain(gateAnswersDraftKey("item-1"));
  });

  test("includes the key of the answers to the questions of a stop", () => {
    expect(itemDraftKeys("item-1")).toContain(inputAnswersDraftKey("item-1"));
  });

  test("has no key shared by two drafts", () => {
    expect(new Set(itemDraftKeys("item-1")).size).toBe(
      itemDraftKeys("item-1").length,
    );
  });

  test("keeps the drafts of two items apart", () => {
    expect(itemDraftKeys("item-1")).not.toContain(editDraftKey("item-2"));
  });
});
