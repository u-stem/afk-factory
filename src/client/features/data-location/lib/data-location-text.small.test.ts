import { describe, expect, test } from "bun:test";

import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import {
  describeDataLocation,
  type WorkspaceUsage,
} from "@/client/features/data-location/lib/data-location-text";

const LOCATION: DataLocation = {
  database: { path: "/data/afk-factory.db", bytes: 2_200_000 },
  workspace: { path: "/data" },
  freeBytes: 418_000_000_000,
};

const MEASURED: WorkspaceUsage = { kind: "measured", bytes: 4_400_000_000 };
const MEASURING: WorkspaceUsage = { kind: "measuring" };

describe("describeDataLocation", () => {
  test("writes the size of the database", () => {
    expect(describeDataLocation(LOCATION, MEASURED).database.amount).toBe(
      "2.2 MB",
    );
  });

  test("keeps the path of the database", () => {
    expect(describeDataLocation(LOCATION, MEASURED).database.path).toBe(
      "/data/afk-factory.db",
    );
  });

  test("writes 不明 when the size of the database is not known", () => {
    const location = {
      ...LOCATION,
      database: { ...LOCATION.database, bytes: null },
    };

    expect(describeDataLocation(location, MEASURED).database.amount).toBe(
      "不明",
    );
  });

  test("writes メモリ for a database in memory", () => {
    const location = { ...LOCATION, database: { path: null, bytes: null } };

    expect(describeDataLocation(location, MEASURED).database.amount).toBe(
      "メモリ",
    );
  });

  test("keeps no path for a database in memory", () => {
    const location = { ...LOCATION, database: { path: null, bytes: null } };

    expect(describeDataLocation(location, MEASURED).database.path).toBeNull();
  });

  test("keeps the path of the workspace", () => {
    expect(describeDataLocation(LOCATION, MEASURED).workspace.path).toBe(
      "/data",
    );
  });

  test("writes the size of the workspace", () => {
    expect(describeDataLocation(LOCATION, MEASURED).workspace.amount).toBe(
      "4.4 GB",
    );
  });

  test("writes 計測中 while the workspace is measured", () => {
    expect(describeDataLocation(LOCATION, MEASURING).workspace.amount).toBe(
      "計測中",
    );
  });

  test("writes 不明 when the workspace could not be measured", () => {
    const usage: WorkspaceUsage = { kind: "measured", bytes: null };

    expect(describeDataLocation(LOCATION, usage).workspace.amount).toBe("不明");
  });

  test("writes the free bytes", () => {
    expect(describeDataLocation(LOCATION, MEASURED).free).toBe("418 GB");
  });

  test("writes 不明 when the free bytes are not known", () => {
    const location = { ...LOCATION, freeBytes: null };

    expect(describeDataLocation(location, MEASURED).free).toBe("不明");
  });

  test("keeps the values that are known when one is not", () => {
    const usage: WorkspaceUsage = { kind: "measured", bytes: null };

    expect(describeDataLocation(LOCATION, usage).database.amount).toBe(
      "2.2 MB",
    );
  });
});
