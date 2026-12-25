import { describe, expect, test } from "bun:test";

import { LIMIT_STOP_REASONS, SHORT_REASONS } from "@/server/domain/stage-cap";
import {
  limitPlaceText,
  RUN_LIMIT_PLACE_TEXT,
  STAGE_LIMIT_PLACE_TEXT,
} from "@/shared/limit-place-text";

describe("limitPlaceText", () => {
  test("tells the place for every reason of a limit that the server gives", () => {
    expect(
      [...LIMIT_STOP_REASONS, ...SHORT_REASONS].map((reason) => [
        reason,
        limitPlaceText(reason),
      ]),
    ).toEqual([
      ["budget_cap", STAGE_LIMIT_PLACE_TEXT],
      ["time_cap", STAGE_LIMIT_PLACE_TEXT],
      ["run_budget", RUN_LIMIT_PLACE_TEXT],
      ["run_time", RUN_LIMIT_PLACE_TEXT],
      ["run_limit", RUN_LIMIT_PLACE_TEXT],
      ["budget_short", RUN_LIMIT_PLACE_TEXT],
      ["time_short", RUN_LIMIT_PLACE_TEXT],
    ]);
  });

  test.each([["agent_error"], [null], [undefined]])(
    "tells no place for %p",
    (reason) => {
      expect(limitPlaceText(reason)).toBeUndefined();
    },
  );
});
