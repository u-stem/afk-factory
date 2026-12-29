import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  phoneSocketPath,
  preparePhoneSocket,
  sealPhoneSocket,
} from "@/server/infrastructure/phone-socket";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "phone-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const modeOf = (path: string) => statSync(path).mode & 0o777;
const listen = (path: string) =>
  Bun.serve({ unix: path, fetch: () => new Response("ok") });

// 強制終了されたサーバーが残す、誰も待ち受けていないソケット。
async function leaveStaleSocket(path: string): Promise<void> {
  const script = `Bun.serve({ unix: ${JSON.stringify(path)}, fetch: () => new Response() }); process.kill(process.pid, "SIGKILL");`;
  await Bun.spawn([process.execPath, "-e", script]).exited;
}

describe("preparePhoneSocket", () => {
  // Bun は長いパスでも待ち受けるが、Tailscale はつなげない。画面は「つながっています」のまま、デバイスだけが失敗する。
  test("refuses a path that is too long to connect to", async () => {
    const path = phoneSocketPath(join(home, "x".repeat(103)), 23_500);

    await expect(preparePhoneSocket(path)).rejects.toThrow("too long");
  });

  test("makes a folder that only the owner can enter", async () => {
    const path = phoneSocketPath(home, 23_500);
    await preparePhoneSocket(path);

    expect(modeOf(join(home, "phone"))).toBe(0o700);
  });

  test("closes a folder that others could enter", async () => {
    const path = phoneSocketPath(home, 23_500);
    mkdirSync(join(home, "phone"));
    chmodSync(join(home, "phone"), 0o755);
    await preparePhoneSocket(path);

    expect(modeOf(join(home, "phone"))).toBe(0o700);
  });

  test("removes the socket that a killed server left", async () => {
    const path = phoneSocketPath(home, 23_500);
    await preparePhoneSocket(path);
    await leaveStaleSocket(path);
    const left = existsSync(path);
    await preparePhoneSocket(path);

    expect([left, existsSync(path)]).toEqual([true, false]);
  });

  test("does not take the socket of a server that runs", async () => {
    const path = phoneSocketPath(home, 23_500);
    await preparePhoneSocket(path);
    const server = listen(path);
    const outcome = await preparePhoneSocket(path).then(
      () => "taken",
      () => "refused",
    );
    await server.stop(true);

    expect(outcome).toBe("refused");
  });

  test("does not remove a file that is not a socket", async () => {
    const path = phoneSocketPath(home, 23_500);
    await preparePhoneSocket(path);
    writeFileSync(path, "notes");
    const outcome = await preparePhoneSocket(path).then(
      () => "taken",
      () => "refused",
    );

    expect([outcome, existsSync(path)]).toEqual(["refused", true]);
  });

  test("does not follow a link in place of the folder", async () => {
    mkdirSync(join(home, "elsewhere"));
    symlinkSync(join(home, "elsewhere"), join(home, "phone"));
    const outcome = await preparePhoneSocket(
      phoneSocketPath(home, 23_500),
    ).then(
      () => "taken",
      () => "refused",
    );

    expect(outcome).toBe("refused");
  });
});

describe("sealPhoneSocket", () => {
  test("lets only the owner write to the socket", async () => {
    const path = phoneSocketPath(home, 23_500);
    await preparePhoneSocket(path);
    const server = listen(path);
    sealPhoneSocket(path);
    const mode = modeOf(path);
    await server.stop(true);

    expect(mode).toBe(0o600);
  });
});
