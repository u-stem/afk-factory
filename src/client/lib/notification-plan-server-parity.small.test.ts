import { expect, test } from "bun:test";

import { ACTIVITY_WINDOW_MS } from "@/client/lib/notification-activity";
import {
  KEPT_CI_FAILURES,
  planNotifications,
} from "@/client/lib/notification-plan";
import {
  KEPT_CI_FAILURE_KEYS,
  planPhonePush,
  SCREEN_WATCHED_MS,
} from "@/server/domain/phone-push";

// Mac の画面の通知とデバイスへの通知は、同じ人の出番を、同じ回数だけ知らせる。決め方は、画面とサーバーに1つずつある。
test("a phone is told exactly what the browser on the Mac would show", () => {
  const failed = Array.from(
    { length: KEPT_CI_FAILURE_KEYS + 2 },
    (_, index) => `pull_request_ci_failed:${index}`,
  );
  const present = ["new", "seen", "pull_request_ci_failed:1"];
  const handled = ["gone", "seen", ...failed];

  const browser = planNotifications({
    entries: present.map((key) => ({ key })),
    handled,
    shown: [],
    looking: false,
  });
  const phone = planPhonePush(present, handled);

  expect({
    show: phone.fresh,
    handled: [...phone.told, ...phone.fresh],
  }).toEqual({
    show: browser.show.map(({ key }) => key),
    handled: [...browser.handled],
  });
});

test("both keep the same number of failed CI that are gone", () => {
  expect(KEPT_CI_FAILURE_KEYS).toBe(KEPT_CI_FAILURES);
});

test("both take the user for gone after the same time", () => {
  expect(SCREEN_WATCHED_MS).toBe(ACTIVITY_WINDOW_MS);
});
