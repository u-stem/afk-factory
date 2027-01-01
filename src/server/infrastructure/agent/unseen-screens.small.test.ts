import { describe, expect, test } from "bun:test";

import { SCREEN_LOOK_LIMITS } from "@/server/domain/screen-look";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import { UNSEEN_SCREENS_FORMAT } from "@/server/infrastructure/agent/unseen-screens";

const SCREEN = {
  screen: "dialog",
  state: "can_look",
  reason: "not yet",
} as const;

describe("UNSEEN_SCREENS_FORMAT", () => {
  test.each([[[SCREEN]], [[]]])("reads the screens %p", (screens) => {
    expect(UNSEEN_SCREENS_FORMAT.parse({ screens })).toEqual(screens);
  });

  test("puts a screen on one line and cuts it instead of refusing it", () => {
    const long = `a\n${"b".repeat(SCREEN_LOOK_LIMITS.textLength)}`;

    expect(
      UNSEEN_SCREENS_FORMAT.parse({ screens: [{ ...SCREEN, screen: long }] }),
    ).toEqual([
      {
        ...SCREEN,
        screen: `a?${"b".repeat(SCREEN_LOOK_LIMITS.textLength - 2)}…`,
      },
    ]);
  });

  test.each([
    ["nothing", undefined],
    ["no list", {}],
    ["an unknown state", { screens: [{ ...SCREEN, state: "later" }] }],
    ["an empty screen", { screens: [{ ...SCREEN, screen: " " }] }],
  ])("returns nothing for %s", (_name, value) => {
    expect(UNSEEN_SCREENS_FORMAT.parse(value)).toBeUndefined();
  });

  test("asks for the shape that it reads", () => {
    expect(
      satisfiesJsonSchema(UNSEEN_SCREENS_FORMAT.jsonSchema, {
        screens: [SCREEN],
      }),
    ).toBe(true);
  });

  test.each([
    ["no list", {}],
    ["a screen without a state", { screens: [{ screen: "a", reason: "b" }] }],
  ])("asks for a shape that refuses %s", (_name, value) => {
    expect(satisfiesJsonSchema(UNSEEN_SCREENS_FORMAT.jsonSchema, value)).toBe(
      false,
    );
  });
});
