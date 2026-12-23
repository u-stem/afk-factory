import { describe, expect, test } from "bun:test";

import {
  HISTORY_TURNS,
  QUESTION_MAX_LENGTH,
  TURN_TEXT_MAX_LENGTH,
  VIEW_PATH_MAX_LENGTH,
} from "@/client/features/assistant/lib/limits";
import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import { assistantQuestionBody } from "@/server/presentation/schemas/assistant";

const body = (path: string) => ({ question: "q", view: { path }, turns: [] });

describe("the limits of a question", () => {
  test("are the ones of the server", () => {
    expect([QUESTION_MAX_LENGTH, HISTORY_TURNS, TURN_TEXT_MAX_LENGTH]).toEqual([
      ASSISTANT_LIMITS.question,
      ASSISTANT_LIMITS.turns,
      ASSISTANT_LIMITS.turnText,
    ]);
  });

  test("allow a path as long as the server takes, and no longer", () => {
    const accepted = (length: number) =>
      assistantQuestionBody.safeParse(body("p".repeat(length))).success;

    expect([
      accepted(VIEW_PATH_MAX_LENGTH),
      accepted(VIEW_PATH_MAX_LENGTH + 1),
    ]).toEqual([true, false]);
  });
});
