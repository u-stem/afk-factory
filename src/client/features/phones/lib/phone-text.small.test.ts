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
      tunnelGuide({ kind: "ready", host: "mac.ts.net", serveCommand: null }),
    ).toEqual({
      state: "この Mac の Tailscale につながっています",
      next: "https://mac.ts.net",
      code: null,
      ready: true,
    });
  });

  test("gives the command that is still to be run", () => {
    expect(
      tunnelGuide({
        kind: "not_served",
        host: "mac.ts.net",
        serveCommand: "sudo tailscale serve --bg unix:/a.sock",
      }),
    ).toEqual({
      state: "あと1つで使えます",
      next: "ターミナルで、次のコマンドを1回だけ実行してください。Mac のパスワードを聞かれます。",
      code: "sudo tailscale serve --bg unix:/a.sock",
      ready: false,
    });
  });

  test("tells how to end the publishing first", () => {
    expect(
      tunnelGuide({ kind: "public", host: null, serveCommand: null }),
    ).toEqual({
      state: "Tailscale が、この Mac をインターネットに公開しています",
      next: "公開をやめるまで、スマホは登録できません。やめるには、次のコマンドを実行してください。",
      code: "sudo tailscale funnel reset",
      ready: false,
    });
  });

  test.each(["missing", "signed_out", "no_owner", "no_https"] as const)(
    "tells one thing to do when the state is %s",
    (kind) => {
      const { state, next } = textOf({ kind, host: null, serveCommand: null });

      expect([state.length > 0, next.endsWith("。")]).toEqual([true, true]);
    },
  );
});
