import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  LOGIN_WARNING_MS,
  type LoginState,
  loginState,
} from "@/client/features/factory/lib/login";

const NOW = Date.parse("2026-12-04T00:00:00.000Z");

function login(loggedIn: boolean, expiresAt: number | null) {
  return {
    loggedIn,
    expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
    command: "claude auth login",
  };
}

describe("loginState", () => {
  const cases: readonly (readonly [string, Factory["login"], LoginState])[] = [
    ["not logged in", login(false, null), "logged_out"],
    [
      "not logged in even with a past expiry",
      login(false, NOW - 1000),
      "logged_out",
    ],
    ["logged in with no expiry known", login(true, null), "logged_in"],
    [
      "expiry more than 7 days away",
      login(true, NOW + LOGIN_WARNING_MS + 1),
      "logged_in",
    ],
    [
      "expiry exactly 7 days away",
      login(true, NOW + LOGIN_WARNING_MS),
      "expiring",
    ],
    ["expiry within 7 days", login(true, NOW + 60_000), "expiring"],
    ["expiry just passed", login(true, NOW), "expired"],
    ["expiry long past", login(true, NOW - LOGIN_WARNING_MS), "expired"],
  ];

  test.each(cases)("tells the login state (%s)", (_case, value, expected) => {
    expect(loginState(value, NOW)).toBe(expected);
  });
});
