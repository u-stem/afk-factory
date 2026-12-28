import { describe, expect, test } from "bun:test";

import { createScreenPresence } from "@/server/application/screen-presence";
import { SCREEN_WATCHED_MS } from "@/server/domain/phone-push";

function setUp() {
  let now = 1_000_000;
  let away = false;
  const presence = createScreenPresence({
    clock: { now: () => new Date(now) },
    away: () => away,
  });
  return {
    presence,
    advance: (ms: number) => {
      now += ms;
    },
    leave: () => {
      away = true;
    },
  };
}

describe("the screen of the Mac", () => {
  test("is not watched before anyone used it", () => {
    expect(setUp().presence.watched()).toBe(false);
  });

  test("is watched right after someone used it", () => {
    const { presence, advance } = setUp();
    presence.used();
    advance(SCREEN_WATCHED_MS - 1);

    expect(presence.watched()).toBe(true);
  });

  test("is not watched any more when nobody used it for a while", () => {
    const { presence, advance } = setUp();
    presence.used();
    advance(SCREEN_WATCHED_MS);

    expect(presence.watched()).toBe(false);
  });

  test("is not watched while the user is away, even right after the last use", () => {
    const { presence, leave } = setUp();
    presence.used();
    leave();

    expect(presence.watched()).toBe(false);
  });
});
