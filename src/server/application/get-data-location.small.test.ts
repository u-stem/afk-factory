import { describe, expect, test } from "bun:test";

import { createGetDataLocation } from "@/server/application/get-data-location";
import type { DataLocation } from "@/server/application/ports/data-location";

const LOCATION: DataLocation = {
  database: { path: "/data/afk-factory.db", bytes: 2_200_000 },
  workspace: { path: "/data" },
  freeBytes: 418_000_000_000,
};

describe("createGetDataLocation", () => {
  test("returns what the source read", async () => {
    const getDataLocation = createGetDataLocation({
      source: { read: () => Promise.resolve(LOCATION) },
    });

    expect(await getDataLocation()).toEqual(LOCATION);
  });
});
