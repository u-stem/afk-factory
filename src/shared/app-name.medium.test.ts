import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { APP_NAME as SERVER_APP_NAME } from "@/server/domain/app-name";
import { APP_NAME } from "@/shared/app-name";

const CLIENT = join(import.meta.dir, "..", "client");

// 定数を読めないファイルと、`shared` を import できないサーバーが、同じ名前を持つことを、ここで確かめる。
describe("APP_NAME", () => {
  test("is the name that the server uses", () => {
    expect(SERVER_APP_NAME).toBe(APP_NAME);
  });

  test("is the title in index.html", async () => {
    expect(await Bun.file(join(CLIENT, "index.html")).text()).toContain(
      `<title>${APP_NAME}</title>`,
    );
  });

  test("is the name of the installed app", async () => {
    expect(
      await Bun.file(join(CLIENT, "pwa", "manifest.webmanifest")).json(),
    ).toMatchObject({ name: APP_NAME, short_name: APP_NAME });
  });
});
