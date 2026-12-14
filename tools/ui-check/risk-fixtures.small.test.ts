import { describe, expect, test } from "bun:test";

import { RISK_TITLES, riskFilesFor } from "./risk-fixtures";

describe("riskFilesFor", () => {
  test("adds a migration and a manifest for the high-risk item", () => {
    expect(riskFilesFor(RISK_TITLES.high).map((file) => file.path)).toEqual([
      "db/migrations/0002_add_stock_count.sql",
      "package.json",
    ]);
  });

  test("adds the same files for the item whose pull request is closed", () => {
    expect(riskFilesFor(RISK_TITLES.closed)).toEqual(
      riskFilesFor(RISK_TITLES.high),
    );
  });

  test("adds the type-check config for the medium-risk item", () => {
    expect(riskFilesFor(RISK_TITLES.medium).map((file) => file.path)).toEqual([
      "tsconfig.json",
    ]);
  });

  test("adds nothing for another item", () => {
    expect(riskFilesFor("ほかの項目")).toEqual([]);
  });

  test("adds nothing when the title is unknown", () => {
    expect(riskFilesFor(null)).toEqual([]);
  });
});
