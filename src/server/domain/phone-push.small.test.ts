import { describe, expect, test } from "bun:test";

import {
  isPushEndpoint,
  KEPT_CI_FAILURE_KEYS,
  planPhonePush,
} from "@/server/domain/phone-push";

describe("isPushEndpoint", () => {
  test("accepts an address of the delivery of Apple", () => {
    expect(isPushEndpoint("https://web.push.apple.com/QGuQyavXutnMH")).toBe(
      true,
    );
  });

  test.each([
    ["another host", "https://example.com/push"],
    ["a host that only ends alike", "https://evilpush.apple.com/x"],
    ["the bare domain", "https://push.apple.com/x"],
    ["a host with the name inside", "https://web.push.apple.com.example.com/x"],
    ["no encryption", "http://web.push.apple.com/x"],
    ["another port", "https://web.push.apple.com:8443/x"],
    ["a user name", "https://web.push.apple.com@example.com/x"],
    ["a user name on the right host", "https://me@web.push.apple.com/x"],
    ["a password on the right host", "https://:pw@web.push.apple.com/x"],
    ["this Mac", "http://127.0.0.1:23500/api/factory"],
    ["not an address", "web.push.apple.com"],
    ["an endless address", `https://web.push.apple.com/${"x".repeat(2048)}`],
  ])("refuses %s", (_name, address) => {
    expect(isPushEndpoint(address)).toBe(false);
  });
});

describe("planPhonePush", () => {
  test("sends what was not told yet", () => {
    expect(planPhonePush(["a", "b"], ["a"]).fresh).toEqual(["b"]);
  });

  test("keeps the marks of what is still there", () => {
    expect(planPhonePush(["a", "b"], ["a"]).told).toEqual(["a"]);
  });

  test("forgets what is gone, so that it is told again when it comes back", () => {
    expect(planPhonePush([], ["a"]).told).toEqual([]);
  });

  test("remembers a failed CI that is gone, because a repair hides it for a while", () => {
    const key = "pull_request_ci_failed:run-1:abc";

    expect(planPhonePush([], ["a", key]).told).toEqual([key]);
  });

  test("remembers only the newest of the failed CI", () => {
    const keys = Array.from(
      { length: KEPT_CI_FAILURE_KEYS + 1 },
      (_, index) => `pull_request_ci_failed:${index}`,
    );

    expect(planPhonePush([], keys).told).toEqual(keys.slice(1));
  });
});
