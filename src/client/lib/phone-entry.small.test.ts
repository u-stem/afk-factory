import { describe, expect, test } from "bun:test";

import { deviceNameOf, isPhoneEntry } from "@/client/lib/phone-entry";

describe("isPhoneEntry", () => {
  test.each([
    ["127.0.0.1", false],
    ["localhost", false],
    ["my-mac.example.ts.net", true],
  ])("%s is %p", (hostname, expected) => {
    expect(isPhoneEntry(hostname)).toBe(expected);
  });
});

describe("deviceNameOf", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
  const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 10)";

  test.each([
    ["an iPhone", IPHONE, 5, "iPhone"],
    // iPad の Safari は、Mac と同じ名前を名乗る。指で触れる数だけが違う。
    ["an iPad", MAC, 5, "iPad"],
    [
      "an older iPad",
      "Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X)",
      5,
      "iPad",
    ],
    ["a Mac", MAC, 0, "Mac"],
    ["an Android phone", ANDROID, 5, "Android"],
    ["anything else", "curl/8", 0, "デバイス"],
  ])("names %s", (_case, userAgent, maxTouchPoints, expected) => {
    expect(deviceNameOf({ userAgent, maxTouchPoints })).toBe(expected);
  });
});
