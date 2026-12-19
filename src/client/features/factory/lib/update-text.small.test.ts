import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { updateParts } from "@/client/features/factory/lib/update-text";

function textOf(update: Factory["update"]): string {
  return updateParts(update)
    .map((part) => (part.code ? `\`${part.text}\`` : part.text))
    .join("");
}

describe("updateParts", () => {
  test.each<[string, Factory["update"], string]>([
    ["checking", { kind: "checking" }, "新しい版を確認しています"],
    ["current", { kind: "current" }, "最新です"],
    [
      "a release that can be installed",
      { kind: "available", tag: "v0.22.0", blocker: null },
      "v0.22.0 があります。`afkctl update` で更新できます。",
    ],
    [
      "a release blocked by changes",
      { kind: "available", tag: "v0.22.0", blocker: "dirty" },
      "v0.22.0 があります。チェックアウトにコミットしていない変更があるため、更新できません。",
    ],
    [
      "a release blocked by commits of the checkout",
      { kind: "available", tag: "v0.22.0", blocker: "diverged" },
      "v0.22.0 があります。チェックアウトに独自のコミットがあるため、更新できません。",
    ],
    [
      "a checkout that waits for a restart",
      { kind: "restart-needed", tag: "v0.22.0", commit: "ab".repeat(20) },
      "チェックアウトは v0.22.0 です。`afkctl service restart` で切り替わります。",
    ],
    [
      "a checkout without a tag that waits for a restart",
      { kind: "restart-needed", tag: null, commit: "ab".repeat(20) },
      "チェックアウトは abababa です。`afkctl service restart` で切り替わります。",
    ],
    [
      "unknown",
      { kind: "unknown" },
      "新しい版を確認できませんでした。ネットワークと gh のログインを確かめてください。",
    ],
    [
      "not-service",
      { kind: "not-service" },
      "サービスとして動かしていないため、ここからは更新を確かめられません。",
    ],
  ])("says %s", (_name, update, sentence) => {
    expect(textOf(update)).toBe(sentence);
  });

  test("puts only the command in the code face", () => {
    expect(
      updateParts({ kind: "available", tag: "v0.22.0", blocker: null })
        .filter((part) => part.code)
        .map((part) => part.text),
    ).toEqual(["afkctl update"]);
  });
});
