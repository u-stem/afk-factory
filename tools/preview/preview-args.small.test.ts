import { describe, expect, test } from "bun:test";

import { formatPreviewReport, parsePreviewPort } from "./preview-args";

describe("parsePreviewPort", () => {
  test("lets the OS choose the port by default", () => {
    expect(parsePreviewPort(undefined)).toBeUndefined();
  });

  test("reads --port", () => {
    expect(parsePreviewPort("4173")).toBe(4173);
  });

  test.each([
    "0",
    "-1",
    "65536",
    "80.5",
    "abc",
    "",
    "1e3",
    "0x50",
    " 80 ",
    "+80",
    "８０",
  ])("rejects the port %p", (port) => {
    expect(() => parsePreviewPort(port)).toThrow(
      "--port must be an integer from 1 to 65535",
    );
  });

  test.each(["23500", "23501", "23502", "23505", "23509"])(
    "rejects the port %p of the real factory",
    (port) => {
      expect(() => parsePreviewPort(port)).toThrow(
        "--port must not be 23500 to 23509",
      );
    },
  );

  test.each(["23499", "23510"])(
    "accepts the port %p next to the real factory's range",
    (port) => {
      expect(parsePreviewPort(port)).toBe(Number(port));
    },
  );
});

describe("formatPreviewReport", () => {
  const PATHS = [
    { template: "/items/:id", path: "/items/0190-item" },
    { template: "/products/:store-id", path: "/products/0190-store" },
  ];

  test("starts with one line that has the base URL", () => {
    const [first] = formatPreviewReport("http://127.0.0.1:4173/", PATHS);

    expect(first).toBe("Serving the seeded factory at http://127.0.0.1:4173");
  });

  test("lists each scene path next to its resolved path", () => {
    const lines = formatPreviewReport("http://127.0.0.1:4173/", PATHS);

    expect(lines).toContain("  /products/:store-id  /products/0190-store");
  });

  test("aligns the resolved paths", () => {
    const lines = formatPreviewReport("http://127.0.0.1:4173/", PATHS);

    expect(lines).toContain("  /items/:id           /items/0190-item");
  });

  test("ends with how to stop", () => {
    const lines = formatPreviewReport("http://127.0.0.1:4173/", PATHS);

    expect(lines.at(-1)).toBe("Press Ctrl-C to stop.");
  });
});
