import { describe, expect, test } from "bun:test";

import {
  closesInText,
  tunnelGuide,
} from "@/client/features/phones/lib/phone-text";

describe("closesInText", () => {
  test.each([
    [300_000, "あと5分で閉じます"],
    [299_000, "あと5分で閉じます"],
    [60_001, "あと2分で閉じます"],
    [60_000, "あと1分で閉じます"],
    [1, "あと1分で閉じます"],
  ])("%d ms is %s", (remaining, text) => {
    expect(closesInText(remaining)).toBe(text);
  });
});

describe("tunnelGuide", () => {
  const textOf = (tunnel: Parameters<typeof tunnelGuide>[0]) => {
    const { state, next } = tunnelGuide(tunnel);
    return { state, next };
  };

  test("only tells the place when the phone can connect", () => {
    expect(
      tunnelGuide({ kind: "ready", host: "mac.ts.net", command: null }),
    ).toEqual({
      state: "この Mac の Tailscale につながっています",
      next: "https://mac.ts.net",
      code: null,
      link: null,
      url: "https://mac.ts.net",
    });
  });

  test("tells how to follow a new name or account, and lets it start", () => {
    expect(
      tunnelGuide({ kind: "moved", host: "mac.ts.net", command: null }),
    ).toEqual({
      state: "Tailscale のアカウントか、この Mac の名前が変わりました",
      next: "登録したデバイスは、つながりません。「登録を始める」を押すと、今のアカウントと名前に合わせます。",
      code: null,
      link: null,
      url: "https://mac.ts.net",
    });
  });

  test.each([
    "missing",
    "not_running",
    "signed_out",
    "no_owner",
    "not_served",
    "public",
    "shared",
  ] as const)("gives the command to run when the state is %s", (kind) => {
    const { code, url } = tunnelGuide({ kind, host: null, command: "run" });

    expect({ code, url }).toEqual({ code: "run", url: null });
  });

  test("opens the page where HTTPS is turned on", () => {
    const { link, url } = tunnelGuide({
      kind: "no_https",
      host: null,
      command: null,
    });

    expect([link?.href, url]).toEqual([
      "https://login.tailscale.com/admin/dns",
      null,
    ]);
  });

  // 利用者が別の用途で公開しているものまで消えるので、流す前に分かるようにする。
  test("tells that ending the publishing removes the other settings", () => {
    expect(
      textOf({ kind: "public", host: null, command: "run" }).next,
    ).toContain("すべて消して");
  });

  test.each([
    "missing",
    "not_running",
    "signed_out",
    "no_owner",
    "no_https",
    "not_served",
    "public",
    "shared",
    "moved",
  ] as const)("tells what to do next when the state is %s", (kind) => {
    const { state, next } = textOf({ kind, host: "mac.ts.net", command: null });

    expect([state.length > 0, next.endsWith("。")]).toEqual([true, true]);
  });
});
