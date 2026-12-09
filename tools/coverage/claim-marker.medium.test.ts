import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { claimMarker, MARKER_STALE_AFTER_MS } from "./claim-marker";

const NOW = Date.now();

let dir: string;
let marker: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-marker-"));
  marker = join(dir, "marker");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("claimMarker", () => {
  test("claims a marker that does not exist", () => {
    expect(claimMarker(marker, NOW)).toBe(true);
  });

  test("does not claim a marker that was just claimed", () => {
    claimMarker(marker, NOW);

    expect(claimMarker(marker, NOW)).toBe(false);
  });

  test("claims again a marker left for more than an hour", () => {
    writeFileSync(marker, "");
    const old = new Date(NOW - MARKER_STALE_AFTER_MS - 1000);
    utimesSync(marker, old, old);

    expect(claimMarker(marker, NOW)).toBe(true);
  });

  test("does not claim when the folder is missing", () => {
    expect(claimMarker(join(dir, "missing", "marker"), NOW)).toBe(false);
  });
});
