import { describe, expect, test } from "bun:test";

import {
  SETTINGS_LABELS,
  SETTINGS_VIEWS,
} from "@/client/features/settings/lib/settings-pages";

describe("SETTINGS_VIEWS", () => {
  test("puts every page in the list once", () => {
    expect([...SETTINGS_VIEWS].map(String).toSorted()).toEqual(
      Object.keys(SETTINGS_LABELS).toSorted(),
    );
  });

  test("starts with the page that opens first", () => {
    expect(SETTINGS_VIEWS[0]).toBe("general");
  });
});
