import { describe, expect, test } from "bun:test";

import {
  cli,
  fakeIo,
  fakeServer,
  json,
  noContent,
  summary,
  urlOf,
} from "@/cli/fakes.test-support";

describe("urlOf", () => {
  test.each([
    ["a string", "http://127.0.0.1/a"],
    ["a URL", new URL("http://127.0.0.1/a")],
    ["a request", new Request("http://127.0.0.1/a")],
  ])("reads the address of %s", (_case, input) => {
    expect(urlOf(input)).toBe("http://127.0.0.1/a");
  });
});

describe("fakeServer", () => {
  test("answers with the route and records the request", async () => {
    const server = fakeServer({ "POST /api/x": json({ ok: true }, 201) });

    const response = await server.transport("http://127.0.0.1/api/x", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    });

    expect([response.status, server.calls]).toEqual([
      201,
      [{ method: "POST", path: "/api/x", body: { a: 1 } }],
    ]);
  });

  test("answers with a function of the request", async () => {
    const server = fakeServer({
      "GET /api/x": (call) => json({ path: call.path }),
    });

    const response = await server.transport("http://127.0.0.1/api/x");

    expect(await response.json()).toEqual({ path: "/api/x" });
  });

  test("answers 500 for a route that was not decided", async () => {
    const server = fakeServer({});

    const response = await server.transport("http://127.0.0.1/api/x");

    expect(response.status).toBe(500);
  });
});

describe("noContent", () => {
  test("is 204", () => {
    expect(noContent().status).toBe(204);
  });
});

describe("fakeIo", () => {
  test("collects what is written to the output and the error", () => {
    const { io, stdout, stderr } = fakeIo();

    io.out("a");
    io.err("b");

    expect([stdout(), stderr()]).toEqual(["a", "b"]);
  });

  test("reads an empty standard input by default", async () => {
    expect(await fakeIo().io.readStdin(10)).toEqual({ kind: "ok", text: "" });
  });

  test("cannot read a file by default", async () => {
    expect(await fakeIo().io.readFile("x", 10)).toEqual({
      kind: "unreadable",
    });
  });

  test("answers 500 to a request by default", async () => {
    const response = await fakeIo().io.transport("http://127.0.0.1/");

    expect(response.status).toBe(500);
  });
});

describe("cli", () => {
  test("runs the command against the fake server", async () => {
    const result = await cli(["products"], {
      "GET /api/products": json({ items: [] }),
    });

    expect(result.code).toBe(0);
  });
});

describe("summary", () => {
  test("numbers the items in turn", () => {
    // 連番はプロセスで共有するので、始まりの値には頼らない。ほかのテストのファイルが先に進めていることがある。
    const first = summary().number;

    expect(summary().number).toBe(first + 1);
  });
});
