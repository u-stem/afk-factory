import { describe, expect, test } from "bun:test";
import { createPublicKey, verify } from "node:crypto";

import {
  createPushIdentity,
  pushKeyPath,
} from "@/server/infrastructure/push-identity";

// 規格の文書(RFC 8291)に載っている公開の値。本物の鍵ではない。
const PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const PUBLIC =
  "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const APPLE = "https://web.push.apple.com";
const HOUR_MS = 60 * 60 * 1000;

function setUp() {
  let now = Date.parse("2026-12-28T00:00:00.000Z");
  const identity = createPushIdentity(PRIVATE, () => now);
  return {
    identity,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

// `vapid t=<JWT>, k=<公開鍵>` を、中身に戻す。
function read(header: string) {
  const [, token = "", key = ""] =
    /^vapid t=(\S+), k=(\S+)$/.exec(header) ?? [];
  const [head = "", claims = "", signature = ""] = token.split(".");
  const decode = (part: string): unknown =>
    JSON.parse(Buffer.from(part, "base64url").toString());
  return { key, head, claims, signature, decode };
}

describe("the identity of this Mac", () => {
  test("has the public key of the private key", () => {
    expect(setUp().identity.publicKey).toBe(PUBLIC);
  });

  test("names Apple, the time it ends and no person", () => {
    const { claims, decode } = read(
      setUp().identity.authorization(`${APPLE}/a`),
    );

    expect(decode(claims)).toEqual({
      aud: APPLE,
      exp: Date.parse("2026-12-28T12:00:00.000Z") / 1000,
      sub: "https://example.com",
    });
  });

  test("tells how it is signed", () => {
    const { head, decode } = read(setUp().identity.authorization(`${APPLE}/a`));

    expect(decode(head)).toEqual({ typ: "JWT", alg: "ES256" });
  });

  test("can be checked with the public key that it carries", () => {
    const { key, head, claims, signature } = read(
      setUp().identity.authorization(`${APPLE}/a`),
    );
    const point = Buffer.from(key, "base64url");

    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        {
          key: createPublicKey({
            format: "jwk",
            key: {
              kty: "EC",
              crv: "P-256",
              x: point.subarray(1, 33).toString("base64url"),
              y: point.subarray(33).toString("base64url"),
            },
          }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  test("is used again within the hour, because Apple refuses frequent new ones", () => {
    const { identity, advance } = setUp();
    const first = identity.authorization(`${APPLE}/a`);
    advance(HOUR_MS);

    expect(identity.authorization(`${APPLE}/b`)).toBe(first);
  });

  test("is made anew long before it ends", () => {
    const { identity, advance } = setUp();
    const first = identity.authorization(`${APPLE}/a`);
    advance(6 * HOUR_MS);

    expect(identity.authorization(`${APPLE}/a`)).not.toBe(first);
  });

  test("is made anew when the clock was far ahead and is set right", () => {
    const { identity, advance } = setUp();
    const first = identity.authorization(`${APPLE}/a`);
    advance(-48 * HOUR_MS);

    expect(identity.authorization(`${APPLE}/a`)).not.toBe(first);
  });

  test("is made for each host of Apple", () => {
    const { claims, decode } = read(
      setUp().identity.authorization("https://other.push.apple.com/a"),
    );

    expect(decode(claims)).toMatchObject({
      aud: "https://other.push.apple.com",
    });
  });
});

test("the key of each server lies in the folder of the phones", () => {
  expect(pushKeyPath("/data", 23500)).toBe("/data/phone/push-23500");
});
