import { describe, expect, test } from "bun:test";

import { readOverview } from "@/server/domain/design-overview";
import { DESIGN_OVERVIEW_FORMAT } from "@/server/infrastructure/design-overview-format";

import { COMBINED_GATE_OVERVIEW, REDONE_OVERVIEW } from "./overview-fixtures";

describe("the sample overviews", () => {
  test.each([
    ["the combined gate", COMBINED_GATE_OVERVIEW],
    ["the redone design", REDONE_OVERVIEW],
  ])("%s is an overview that the server reads as it is", (_name, overview) => {
    expect(readOverview(DESIGN_OVERVIEW_FORMAT.parse(overview))).toEqual(
      overview,
    );
  });
});
