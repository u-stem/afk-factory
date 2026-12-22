import { describe, expect, test } from "bun:test";

import { signInUrl } from "@/server/domain/sign-in";
import { signInScreenUrl, takeSignInCode } from "@/shared/sign-in-url";

// サーバーは `shared` を import できないので、サインインのハッシュの形は、サーバーにも写しがある。
// 食い違わないことを、ここで確かめる(テストはどの層も import できる)。

const CODE = "Ab0-_".repeat(8);

describe("the sign-in hash", () => {
  test("is written the same way as the server writes it", () => {
    expect(signInScreenUrl("http://127.0.0.1:23500", CODE)).toBe(
      signInUrl("http://127.0.0.1:23500/", CODE),
    );
  });

  test("is read as the server writes it", () => {
    const { hash } = new URL(signInUrl("http://127.0.0.1:23500/", CODE));

    expect(takeSignInCode(hash)).toBe(CODE);
  });
});
