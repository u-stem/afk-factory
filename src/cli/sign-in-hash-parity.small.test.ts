import { describe, expect, test } from "bun:test";

import { signInScreenUrl } from "@/cli/screen-url";
import { takeSignInCode } from "@/client/lib/sign-in-hash";
import { signInUrl } from "@/server/domain/sign-in";

// サインインのハッシュの形は、サーバー、画面、`afkctl` が、別々に持つ。層の規則で、同じものを読めないためである。

const CODE = "Ab0-_".repeat(8);

describe("the sign-in hash", () => {
  test("is written the same way by the server and by afkctl", () => {
    expect(signInScreenUrl("http://127.0.0.1:23500", CODE)).toBe(
      signInUrl("http://127.0.0.1:23500/", CODE),
    );
  });

  test("is read by the screen as the server writes it", () => {
    const { hash } = new URL(signInUrl("http://127.0.0.1:23500/", CODE));

    expect(takeSignInCode(hash)).toBe(CODE);
  });
});
