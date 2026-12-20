import { describe, expect, test } from "bun:test";

import { REPLYING_LAUNCH } from "@/server/domain/work-log";
import {
  LAUNCH_MARKER_TYPE,
  launchMarkerLine,
  parseLaunchMarker,
} from "@/server/infrastructure/agent/launch-marker";

const AT = "2026-12-12T01:00:00.000Z";

describe("launchMarkerLine", () => {
  test("is one line of JSON with the type, the phase and the time", () => {
    expect(JSON.parse(launchMarkerLine("fixing", new Date(AT), null))).toEqual({
      type: "afk_factory_launch",
      phase: "fixing",
      at: AT,
    });
  });

  test("has no newline", () => {
    expect(launchMarkerLine("implementing", new Date(AT), null)).not.toContain(
      "\n",
    );
  });

  test("is read back by parseLaunchMarker", () => {
    expect(
      parseLaunchMarker(
        JSON.parse(launchMarkerLine("publishing", new Date(AT), null)),
      ),
    ).toEqual({ label: "publishing", at: AT, key: null });
  });

  test("writes the launch that writes the replies in the same shape as a phase", () => {
    expect(
      JSON.parse(launchMarkerLine(REPLYING_LAUNCH, new Date(AT), null)),
    ).toEqual({
      type: "afk_factory_launch",
      phase: "replying",
      at: AT,
    });
  });

  test("reads the launch that writes the replies back", () => {
    expect(
      parseLaunchMarker(
        JSON.parse(launchMarkerLine(REPLYING_LAUNCH, new Date(AT), null)),
      ),
    ).toEqual({ label: REPLYING_LAUNCH, at: AT, key: null });
  });
});

describe("parseLaunchMarker", () => {
  test.each([
    "preparing",
    "implementing",
    "verifying",
    "fixing",
    "publishing",
    "reporting",
    "replying",
    "pre_reviewing",
    "fixing_findings",
  ])("reads the name %s", (phase) => {
    expect(
      parseLaunchMarker({ type: LAUNCH_MARKER_TYPE, phase, at: AT }),
    ).toEqual({ label: phase, at: AT, key: null });
  });

  test("reads an unknown name as no label, never as the raw string", () => {
    expect(
      parseLaunchMarker({
        type: LAUNCH_MARKER_TYPE,
        phase: "<b>x</b>",
        at: AT,
      }),
    ).toEqual({ label: null, at: AT, key: null });
  });

  test.each<[string, unknown]>([
    ["a missing phase", { type: LAUNCH_MARKER_TYPE, at: AT }],
    ["a missing time", { type: LAUNCH_MARKER_TYPE, phase: "fixing" }],
    [
      "a phase that is not a string",
      { type: LAUNCH_MARKER_TYPE, phase: 3, at: AT },
    ],
    [
      "a time that is not a string",
      { type: LAUNCH_MARKER_TYPE, phase: "fixing", at: 3 },
    ],
    ["another type", { type: "system", phase: "fixing", at: AT }],
    [
      "an extra item",
      { type: LAUNCH_MARKER_TYPE, phase: "fixing", at: AT, more: 1 },
    ],
    ["an array", [LAUNCH_MARKER_TYPE]],
    ["a string", LAUNCH_MARKER_TYPE],
    ["null", null],
  ])("does not read %s as a marker", (_case, value) => {
    expect(parseLaunchMarker(value)).toBeNull();
  });
});

const KEY = "00000000-0000-4000-8000-000000000001";

describe("the launch key in the marker", () => {
  test("is written as an item named key", () => {
    expect(JSON.parse(launchMarkerLine("fixing", new Date(AT), KEY))).toEqual({
      type: "afk_factory_launch",
      phase: "fixing",
      at: AT,
      key: KEY,
    });
  });

  test("is left out when the launch has no key", () => {
    expect(
      "key" in JSON.parse(launchMarkerLine("fixing", new Date(AT), null)),
    ).toBe(false);
  });

  test("is read back by parseLaunchMarker", () => {
    expect(
      parseLaunchMarker(
        JSON.parse(launchMarkerLine("fixing", new Date(AT), KEY)),
      ),
    ).toEqual({ label: "fixing", at: AT, key: KEY });
  });

  test("reads an old line without the item as no key", () => {
    expect(
      parseLaunchMarker({ type: LAUNCH_MARKER_TYPE, phase: "fixing", at: AT }),
    ).toEqual({ label: "fixing", at: AT, key: null });
  });

  test.each<[string, unknown]>([
    ["a number", 3],
    ["a string that is not the shape of an id", "../../etc/passwd"],
    ["an empty string", ""],
    ["null", null],
  ])("reads %s as no key and keeps the marker", (_case, key) => {
    expect(
      parseLaunchMarker({
        type: LAUNCH_MARKER_TYPE,
        phase: "fixing",
        at: AT,
        key,
      }),
    ).toEqual({ label: "fixing", at: AT, key: null });
  });
});
