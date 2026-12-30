import { describe, expect, test } from "bun:test";

import { commandText } from "@/cli/setup/guide";
import {
  phoneCommands,
  phoneSocketOf,
  TAILSCALE_PLACES,
} from "@/cli/setup/phone-commands";
import { phoneSocketPath } from "@/server/infrastructure/phone-socket";
import {
  phoneTunnelCommand,
  resolveTailscaleCommand,
} from "@/server/infrastructure/tailscale-command";

// CLI は、サーバーの内側を import しない(docs/development/dependency-rules.md)。写しが、サーバーと食い違わないことを、ここで確かめる。

const SOCKET = "/Users/example/.local/share/afktory/phone/23500.sock";

describe("the commands for Tailscale", () => {
  for (const place of TAILSCALE_PLACES) {
    test.each(["missing", "not_running", "signed_out", "not_served"] as const)(
      `are the ones of the screen for %s with ${place}`,
      (kind) => {
        expect(commandText(phoneCommands(kind, place, SOCKET))).toBe(
          phoneTunnelCommand(kind, place, SOCKET) ?? "",
        );
      },
    );
  }

  test("quote a path with a space the same way", () => {
    const socket = "/Users/example/My Data/phone/23500.sock";
    const [place] = TAILSCALE_PLACES;

    expect(commandText(phoneCommands("not_served", place, socket))).toBe(
      phoneTunnelCommand("not_served", place, socket) ?? "",
    );
  });

  test("look for Tailscale in the same places in the same order", () => {
    const found = TAILSCALE_PLACES.map((_, index) =>
      resolveTailscaleCommand({}, (path) =>
        TAILSCALE_PLACES.slice(index).some((place) => place === path),
      ),
    );

    expect(found).toEqual([...TAILSCALE_PLACES]);
  });

  test("point at the same socket", () => {
    expect(phoneSocketOf("/data", 23999)).toBe(phoneSocketPath("/data", 23999));
  });
});
