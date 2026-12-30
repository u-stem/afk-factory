import { describe, expect, test } from "bun:test";

import { createClientFiles } from "@/server/presentation/client-files";

function setUp() {
  const loaded: {
    path: string;
    method: string;
    match: string | null;
    others: string[];
  }[] = [];
  const answer = createClientFiles(async (path, { method, headers }) => {
    loaded.push({
      path,
      method,
      match: headers.get("If-None-Match"),
      others: [...headers.keys()].filter((name) => name !== "if-none-match"),
    });
    return new Response(`file ${path}`);
  });
  const ask = (path: string, init?: RequestInit) =>
    answer(new Request(`http://localhost${path}`, init));
  return { ask, loaded };
}

describe("createClientFiles", () => {
  test.each(["/chunk-5czce0dy.css", "/chunk-zvzbhn1m.js", "/font-ab12.woff2"])(
    "loads the file %s",
    async (path) => {
      const { ask } = setUp();

      expect(await (await ask(path)).text()).toBe(`file ${path}`);
    },
  );

  // サーバーのほかの入口へ、要求を渡さない。
  test.each([
    "/",
    "/items/a",
    "/mcp",
    "/api/factory",
    "/register",
    "/.well-known/x.js",
    "/agent/github",
    "/api/a.js",
    "/api%2Ffactory.js",
    "//evil.example/a.js",
    "/..%2fmcp.js",
  ])("answers %s with the page itself", async (path) => {
    const { ask, loaded } = setUp();

    await ask(path);

    expect(loaded.map((each) => each.path)).toEqual(["/"]);
  });

  test("passes only what decides whether the file changed", async () => {
    const { ask, loaded } = setUp();

    await ask("/chunk-a.js", {
      headers: {
        "If-None-Match": '"a"',
        Authorization: "Bearer x",
        Cookie: "a=b",
      },
    });

    expect(loaded).toEqual([
      { path: "/chunk-a.js", method: "GET", match: '"a"', others: [] },
    ]);
  });

  test("asks for the headers only when the browser does", async () => {
    const { ask, loaded } = setUp();

    await ask("/", { method: "HEAD" });

    expect(loaded.map((each) => each.method)).toEqual(["HEAD"]);
  });

  test("refuses a request that would change something", async () => {
    const { ask, loaded } = setUp();

    const response = await ask("/", { method: "POST", body: "x" });

    expect([response.status, response.headers.get("Allow"), loaded]).toEqual([
      405,
      "GET, HEAD",
      [],
    ]);
  });
});
