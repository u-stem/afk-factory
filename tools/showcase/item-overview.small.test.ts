import { describe, expect, test } from "bun:test";

import {
  readItemOverview,
  wantsItemOverview,
} from "@/server/domain/item-overview";
import { ITEM_OVERVIEW_FORMAT } from "@/server/infrastructure/item-overview-format";

import { DESCRIPTION_OVERVIEW, LONG_DESCRIPTION } from "./item-overview";

describe("the sample item with a long description", () => {
  test("has a description that the factory draws", () => {
    expect(
      wantsItemOverview({
        kind: "feature",
        source: "ui",
        description: LONG_DESCRIPTION,
      }),
    ).toBe(true);
  });

  test("has an overview that the server reads as it is", () => {
    expect(
      readItemOverview(ITEM_OVERVIEW_FORMAT.parse(DESCRIPTION_OVERVIEW)),
    ).toEqual(DESCRIPTION_OVERVIEW);
  });
});
