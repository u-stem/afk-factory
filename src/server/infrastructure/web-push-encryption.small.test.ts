import { describe, expect, test } from "bun:test";

import { encryptPush } from "@/server/infrastructure/web-push-encryption";

const bytes = (text: string) => Buffer.from(text, "base64url");

// RFC 8291 の5節の例。ほかの実装が作ったものと、1バイトも違わないことを確かめる。鍵は、規格の文書に載っている公開の値である。
const EXAMPLE = {
  text: "When I grow up, I want to be a watermelon",
  target: {
    p256dh:
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  },
  random: {
    senderKey: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"),
  },
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
} as const;

describe("encryptPush", () => {
  test("makes the message of the standard's example", () => {
    const { text, target, random, body } = EXAMPLE;

    expect(encryptPush(text, target, random).toString("base64url")).toBe(body);
  });

  test("never makes the same message twice", () => {
    const { text, target } = EXAMPLE;

    expect(encryptPush(text, target).equals(encryptPush(text, target))).toBe(
      false,
    );
  });

  test("refuses a key that is not a point of the curve", () => {
    const { text, target } = EXAMPLE;
    const p256dh = Buffer.alloc(65, 4).toString("base64url");

    expect(() => encryptPush(text, { ...target, p256dh })).toThrow();
  });
});
