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
    expect(JSON.parse(launchMarkerLine("fixing", new Date(AT)))).toEqual({
      type: "afk_factory_launch",
      phase: "fixing",
      at: AT,
    });
  });

  test("has no newline", () => {
    expect(launchMarkerLine("implementing", new Date(AT))).not.toContain("\n");
  });

  test("is read back by parseLaunchMarker", () => {
    expect(
      parseLaunchMarker(
        JSON.parse(launchMarkerLine("publishing", new Date(AT))),
      ),
    ).toEqual({ label: "publishing", at: AT });
  });

  test("writes the launch that writes the replies in the same shape as a phase", () => {
    expect(JSON.parse(launchMarkerLine(REPLYING_LAUNCH, new Date(AT)))).toEqual(
      {
        type: "afk_factory_launch",
        phase: "replying",
        at: AT,
      },
    );
  });

  test("reads the launch that writes the replies back", () => {
    expect(
      parseLaunchMarker(
        JSON.parse(launchMarkerLine(REPLYING_LAUNCH, new Date(AT))),
      ),
    ).toEqual({ label: REPLYING_LAUNCH, at: AT });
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
  ])("reads the name %s", (phase) => {
    expect(
      parseLaunchMarker({ type: LAUNCH_MARKER_TYPE, phase, at: AT }),
    ).toEqual({ label: phase, at: AT });
  });

  test("reads an unknown name as no label, never as the raw string", () => {
    expect(
      parseLaunchMarker({
        type: LAUNCH_MARKER_TYPE,
        phase: "<b>x</b>",
        at: AT,
      }),
    ).toEqual({ label: null, at: AT });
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
