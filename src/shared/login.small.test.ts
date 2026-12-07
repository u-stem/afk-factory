import { describe, expect, test } from "bun:test";

import type { Factory } from "@/shared/api-types";
import {
  LOGIN_WARNING_MS,
  loginSentence,
  type LoginState,
  loginState,
} from "@/shared/login";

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

describe("loginSentence", () => {
  // 日付は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
  const now = new Date(2026, 11, 4, 8, 30);
  const at = (date: Date) => login(true, date.getTime());

  test.each<[string, Factory["login"], string]>([
    [
      "logged in with an expiry far away",
      at(new Date(2026, 11, 31, 9, 0)),
      "ログインしています（期限: 12月31日）",
    ],
    [
      "logged in with an expiry in the next year",
      at(new Date(2027, 0, 15, 9, 0)),
      "ログインしています（期限: 2027年1月15日）",
    ],
    ["logged in with no expiry known", login(true, null), "ログインしています"],
    ["not logged in", login(false, null), "ログインしていません"],
    ["expired", at(new Date(2026, 11, 4, 8, 0)), "ログインの期限が切れました"],
    [
      "expiring within 7 days",
      at(new Date(2026, 11, 7, 9, 0)),
      "ログインの期限が 12月7日 に切れます",
    ],
  ])("tells the login state in a sentence (%s)", (_case, value, expected) => {
    expect(loginSentence(value, now)).toBe(expected);
  });

  test("writes the year of an expiry that comes after New Year", () => {
    const lateDecember = new Date(2026, 11, 30, 8, 30);

    expect(loginSentence(at(new Date(2027, 0, 2, 9, 0)), lateDecember)).toBe(
      "ログインの期限が 2027年1月2日 に切れます",
    );
  });

  test("writes the date of the expiry in the given time zone", () => {
    const utcNow = new Date("2026-12-07T00:00:00.000Z");
    const expiry = login(true, Date.parse("2026-12-31T20:00:00.000Z"));

    expect(loginSentence(expiry, utcNow, "Asia/Tokyo")).toBe(
      "ログインしています（期限: 2027年1月1日）",
    );
  });
});
