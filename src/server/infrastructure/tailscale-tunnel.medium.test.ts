import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createTailscaleTunnel } from "@/server/infrastructure/tailscale-tunnel";

const SOCKET = "/data/phone/23500.sock";
const HOST = "my-mac.example.ts.net";
const STATUS = JSON.stringify({
  BackendState: "Running",
  CertDomains: [HOST],
  Self: { DNSName: `${HOST}.`, UserID: 42 },
  User: { "42": { LoginName: "owner@example.com" } },
});

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "tailscale-tunnel-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 渡した引数で答えを変える、偽の tailscale。
function fakeTailscale(script: string): string {
  const path = join(folder, "tailscale");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("createTailscaleTunnel", () => {
  test("asks for the status and for the services", async () => {
    const command = fakeTailscale(
      `case "$*" in "status --json --peers=false") echo '${STATUS}';; "serve status --json") echo '{}';; *) exit 9;; esac`,
    );

    expect(await createTailscaleTunnel(command, SOCKET).read()).toEqual({
      kind: "not_served",
      host: HOST,
      login: "owner@example.com",
    });
  });

  test("is missing without the command", async () => {
    expect(await createTailscaleTunnel(undefined, SOCKET).read()).toEqual({
      kind: "missing",
    });
  });

  test("is missing when the command is gone", async () => {
    const tunnel = createTailscaleTunnel(join(folder, "none"), SOCKET);

    expect(await tunnel.read()).toEqual({ kind: "missing" });
  });

  // 終わりの値は見ない。版によって違っても、出した JSON で決める。
  test("reads the answer of a command that ends with an error", async () => {
    const command = fakeTailscale(
      `echo '{"BackendState":"NeedsLogin"}'; exit 1`,
    );

    expect(await createTailscaleTunnel(command, SOCKET).read()).toEqual({
      kind: "signed_out",
    });
  });

  test("does not wait forever for an answer", async () => {
    const command = fakeTailscale("exec sleep 30");
    const tunnel = createTailscaleTunnel(command, SOCKET, { timeoutMs: 100 });

    expect(await tunnel.read()).toEqual({ kind: "signed_out" });
  });
});
