import { describe, expect, test } from "bun:test";

import {
  askFailure,
  collectOutcome,
  PHONE_SIGN_IN_TEXTS,
} from "@/client/features/sign-in/lib/phone-sign-in";

describe("askFailure", () => {
  test.each([
    ["nothing arrived", undefined, undefined, "unreachable"],
    ["the registration is closed", 409, "closed", "closed"],
    ["too many phones wait", 409, "full", "full"],
    ["the reason cannot be read", 409, undefined, "closed"],
    ["the account is another one", 403, undefined, "refused_account"],
    ["the server broke", 500, undefined, "unreachable"],
    // Mac のサーバーが止まっていると、Tailscale が 502 を返す。
    ["the server is stopped", 502, undefined, "unreachable"],
  ] as const)("when %s", (_case, status, reason, expected) => {
    expect(askFailure(status, reason)).toBe(expected);
  });
});

describe("collectOutcome", () => {
  test("takes the key", () => {
    expect(collectOutcome(200, "key")).toEqual({ kind: "ok", key: "key" });
  });

  test("goes on waiting without a key", () => {
    expect(collectOutcome(200, null)).toEqual({ kind: "waiting" });
  });

  // 403 は、待っている間に、Mac の Tailscale のアカウントか名前が変わったときに返る。待っても、許可は届かない。
  test.each([
    ["the Mac refused it or the time is over", 400],
    ["the Mac no longer takes this account", 403],
  ])("ends when %s", (_case, status) => {
    expect(collectOutcome(status, undefined)).toEqual({ kind: "ended" });
  });

  // 電波が切れた、Mac が少し止まった、などでは、番号を出したまま待つ。
  test.each([undefined, 500, 502])("goes on waiting after %p", (status) => {
    expect(collectOutcome(status, undefined)).toEqual({ kind: "waiting" });
  });
});

describe("PHONE_SIGN_IN_TEXTS", () => {
  test("ends every description with a full stop", () => {
    const wrong = Object.values(PHONE_SIGN_IN_TEXTS).filter(
      ({ description }) => !description.endsWith("。"),
    );

    expect(wrong).toEqual([]);
  });
});
