import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";

import { createApplePushSender } from "@/server/infrastructure/apple-push-sender";

// Apple の代わりは、手元のポートで受ける。本物には送らない。
const ENDPOINT = "https://web.push.apple.com/device-1";
const MESSAGE = {
  title: "作業が止まりました",
  body: "ログイン画面を直す",
  tag: "input:1",
  url: "https://mac.example.ts.net/items/1/runs",
};

const servers: ReturnType<typeof Bun.serve>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

type Received = { address: string; headers: Headers; body: Buffer };

function setUp(
  answer: () => Response | Promise<Response> = () =>
    new Response(null, { status: 201 }),
  timeoutMs = 5_000,
) {
  const phone = createECDH("prime256v1");
  phone.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const received: Received[] = [];
  const addresses: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      received.push({
        address: addresses.at(-1) ?? "",
        headers: request.headers,
        body: Buffer.from(await request.arrayBuffer()),
      });
      return answer();
    },
  });
  servers.push(server);
  const sender = createApplePushSender({
    identity: () => ({
      publicKey: "public",
      authorization: (endpoint) => `vapid for ${endpoint}`,
    }),
    timeoutMs,
    transport: (address, init) => {
      addresses.push(address);
      return fetch(`http://127.0.0.1:${server.port}/`, init);
    },
  });
  const target = {
    endpoint: ENDPOINT,
    p256dh: phone.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
  };
  // デバイスの側で、本文を元に戻す。
  const open = (body: Buffer): unknown => {
    const salt = body.subarray(0, 16);
    const [records, keyLength] = [body.readUInt32BE(16), body[20]];
    if (records !== 4096 || keyLength !== 65) throw new Error("wrong header");
    const senderPublic = body.subarray(21, 86);
    const derive = (key: Uint8Array, by: Buffer, info: Buffer, size: number) =>
      new Uint8Array(hkdfSync("sha256", key, by, info, size));
    const shared = derive(
      phone.computeSecret(senderPublic),
      auth,
      Buffer.concat([
        Buffer.from("WebPush: info\0"),
        phone.getPublicKey(),
        senderPublic,
      ]),
      32,
    );
    const decipher = createDecipheriv(
      "aes-128-gcm",
      derive(shared, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
      derive(shared, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
    );
    decipher.setAuthTag(body.subarray(-16));
    const text = Buffer.concat([
      decipher.update(body.subarray(86, -16)),
      decipher.final(),
    ]);
    if (text.at(-1) !== 2) throw new Error("no end mark");
    return JSON.parse(text.subarray(0, -1).toString());
  };
  return { sender, target, received, addresses, open };
}

describe("a notification for a phone", () => {
  test("can be shown by the phone without any program of its own", async () => {
    const { sender, target, received, open } = setUp();
    await sender.send(target, MESSAGE);

    expect(received.map(({ body }) => open(body))).toEqual([
      {
        web_push: 8030,
        notification: {
          title: MESSAGE.title,
          body: MESSAGE.body,
          navigate: MESSAGE.url,
          tag: MESSAGE.tag,
          lang: "ja",
        },
      },
    ]);
  });

  test("goes to the address of the phone with what Apple asks for", async () => {
    const { sender, target, received } = setUp();
    await sender.send(target, MESSAGE);

    expect(
      received.map(({ address, headers }) => ({
        address,
        authorization: headers.get("Authorization"),
        encoding: headers.get("Content-Encoding"),
        ttl: headers.get("TTL"),
        urgency: headers.get("Urgency"),
      })),
    ).toEqual([
      {
        address: ENDPOINT,
        authorization: `vapid for ${ENDPOINT}`,
        encoding: "aes128gcm",
        ttl: "86400",
        urgency: "high",
      },
    ]);
  });

  test("shows nothing of its text to those who carry it", async () => {
    const { sender, target, received } = setUp();
    await sender.send(target, MESSAGE);

    expect(received[0]?.body.includes(Buffer.from(MESSAGE.body))).toBe(false);
  });

  test("stays within the 4 KB of Apple even with a very long name", async () => {
    const { sender, target, received } = setUp();
    const long = "\u0001".repeat(10_000);
    await sender.send(target, { ...MESSAGE, title: long, body: long });

    expect(received[0]?.body.length).toBeLessThanOrEqual(4096);
  });

  test("does not cut a letter in half", async () => {
    const { sender, target, received, open } = setUp();
    await sender.send(target, { ...MESSAGE, body: "🙂".repeat(1000) });

    expect(received.map(({ body }) => open(body))).toMatchObject([
      { notification: { body: `${"🙂".repeat(199)}…` } },
    ]);
  });
});

describe("the answer of Apple", () => {
  test.each([200, 201])("tells that it was taken (%d)", async (status) => {
    const { sender, target } = setUp(() => new Response(null, { status }));

    expect(await sender.send(target, MESSAGE)).toEqual({ kind: "sent" });
  });

  test.each([404, 410])(
    "tells that the address is not used any more (%d)",
    async (status) => {
      const { sender, target } = setUp(() => new Response(null, { status }));

      expect(await sender.send(target, MESSAGE)).toEqual({ kind: "gone" });
    },
  );

  test("gives the reason of a refusal", async () => {
    const { sender, target } = setUp(() =>
      Response.json({ reason: "BadJwtToken" }, { status: 403 }),
    );

    expect(await sender.send(target, MESSAGE)).toEqual({
      kind: "failed",
      reason: "403 BadJwtToken",
    });
  });

  test.each([
    ["a reason that is not a name", () => ({ reason: "bad\nline" })],
    ["no reason", () => ({})],
    ["something else", () => "text"],
  ])("gives only the number for %s", async (_name, body) => {
    const { sender, target } = setUp(() =>
      Response.json(body(), { status: 500 }),
    );

    expect(await sender.send(target, MESSAGE)).toEqual({
      kind: "failed",
      reason: "500",
    });
  });

  test("gives only the number when the answer cannot be read", async () => {
    const { sender, target } = setUp(
      () => new Response("<html>", { status: 503 }),
    );

    expect(await sender.send(target, MESSAGE)).toEqual({
      kind: "failed",
      reason: "503",
    });
  });

  test("is not followed to another place", async () => {
    let answered = 0;
    const { sender, target } = setUp(() => {
      answered += 1;
      // 同じ偽物へ戻す。たどれば、2回目が届く。
      return answered > 1
        ? new Response(null, { status: 201 })
        : new Response(null, { status: 302, headers: { Location: "/" } });
    });
    const result = await sender.send(target, MESSAGE);

    expect([result, answered]).toEqual([{ kind: "failed", reason: "302" }, 1]);
  });

  test("is not waited for without end", async () => {
    const { sender, target } = setUp(async () => {
      await Bun.sleep(1_000);
      return new Response(null, { status: 201 });
    }, 20);

    expect(await sender.send(target, MESSAGE)).toEqual({
      kind: "failed",
      reason: "unreachable",
    });
  });
});

describe("an address that must not be used", () => {
  test("gets nothing when it is not Apple's", async () => {
    const { sender, target, addresses } = setUp();
    const result = await sender.send(
      { ...target, endpoint: "http://127.0.0.1:1/" },
      MESSAGE,
    );

    expect([result, addresses]).toEqual([{ kind: "gone" }, []]);
  });

  test("gets nothing when its key cannot be used", async () => {
    const { sender, target, addresses } = setUp();
    const p256dh = Buffer.alloc(65, 4).toString("base64url");
    const result = await sender.send({ ...target, p256dh }, MESSAGE);

    expect([result, addresses]).toEqual([{ kind: "gone" }, []]);
  });
});

test("tells it apart when the key of this Mac cannot be read", async () => {
  const { target } = setUp();
  const sender = createApplePushSender({
    identity: () => {
      throw new Error("The lock file cannot be used");
    },
    timeoutMs: 1_000,
  });

  expect(await sender.send(target, MESSAGE)).toEqual({
    kind: "failed",
    reason: "no key of this Mac",
  });
});

test("sends with the fetch of the runtime when no other way is given", async () => {
  const fetched = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 201 }),
  );
  const { target } = setUp();
  try {
    const sender = createApplePushSender({
      identity: () => ({ publicKey: "public", authorization: () => "vapid" }),
      timeoutMs: 1_000,
    });
    await sender.send(target, MESSAGE);

    expect(fetched.mock.calls.map(([address]) => address)).toEqual([ENDPOINT]);
  } finally {
    fetched.mockRestore();
  }
});

test("gives the public key that the phone needs", () => {
  expect(setUp().sender.publicKey()).toBe("public");
});
