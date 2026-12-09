import { describe, expect, test } from "bun:test";

import { formatServeReport, parseServeMode } from "./serve-mode";

describe("parseServeMode", () => {
  test("returns nothing when --serve is not given", () => {
    expect(parseServeMode({ theme: "dark" })).toBeUndefined();
  });

  test("lets the OS choose the port by default", () => {
    expect(parseServeMode({ serve: true })).toEqual({ port: undefined });
  });

  test("reads --port", () => {
    expect(parseServeMode({ serve: true, port: "4173" })).toEqual({
      port: 4173,
    });
  });

  test.each(["0", "-1", "65536", "80.5", "abc", ""])(
    "rejects the port %p",
    (port) => {
      expect(() => parseServeMode({ serve: true, port })).toThrow(
        "--port must be an integer from 1 to 65535",
      );
    },
  );

  test("rejects --port without --serve", () => {
    expect(() => parseServeMode({ port: "4173" })).toThrow(
      "--port can only be used with --serve",
    );
  });

  test.each([
    ["path", "/settings"],
    ["theme", "dark"],
    ["accent", "yellow"],
    ["width", "390"],
    ["compare", ".ui-check/base"],
    ["update-docs", true],
    ["check-docs", true],
  ])("rejects --serve with --%s", (option, value) => {
    expect(() => parseServeMode({ serve: true, [option]: value })).toThrow(
      `--serve cannot be combined with --${option}`,
    );
  });

  test("names every option that was given with --serve", () => {
    expect(() =>
      parseServeMode({ serve: true, theme: "dark", width: "390" }),
    ).toThrow("--theme, --width");
  });
});

describe("formatServeReport", () => {
  const PATHS = [
    { template: "/items/:id", path: "/items/0190-item" },
    { template: "/products/:store-id", path: "/products/0190-store" },
  ];

  test("starts with one line that has the base URL", () => {
    const [first] = formatServeReport("http://127.0.0.1:4173/", PATHS);

    expect(first).toBe("Serving the seeded factory at http://127.0.0.1:4173");
  });

  test("lists each scene path next to its resolved path", () => {
    const lines = formatServeReport("http://127.0.0.1:4173/", PATHS);

    expect(lines).toContain("  /products/:store-id  /products/0190-store");
  });

  test("aligns the resolved paths", () => {
    const lines = formatServeReport("http://127.0.0.1:4173/", PATHS);

    expect(lines).toContain("  /items/:id           /items/0190-item");
  });

  test("ends with how to stop", () => {
    const lines = formatServeReport("http://127.0.0.1:4173/", PATHS);

    expect(lines.at(-1)).toBe("Press Ctrl-C to stop.");
  });
});
