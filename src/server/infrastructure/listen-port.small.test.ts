import { describe, expect, test } from "bun:test";

import {
  DEVELOPMENT_PORT,
  InvalidPortError,
  isAddressInUseError,
  PRODUCTION_PORT,
  readPortOverride,
  resolveListenPort,
} from "@/server/infrastructure/listen-port";

describe("resolveListenPort", () => {
  test("listens on the production port in production", () => {
    expect(resolveListenPort({}, false)).toBe(PRODUCTION_PORT);
  });

  test("listens on the development port in development", () => {
    expect(resolveListenPort({}, true)).toBe(DEVELOPMENT_PORT);
  });

  test.each<[string, boolean]>([
    ["production", false],
    ["development", true],
  ])("prefers PORT over the default (%s)", (_case, development) => {
    expect(resolveListenPort({ PORT: "8080" }, development)).toBe(8080);
  });

  test("treats an empty PORT as unset", () => {
    expect(resolveListenPort({ PORT: "" }, true)).toBe(DEVELOPMENT_PORT);
  });

  test("ignores BUN_PORT", () => {
    expect(resolveListenPort({ BUN_PORT: "9000" }, true)).toBe(
      DEVELOPMENT_PORT,
    );
  });

  test.each<[string, string, number]>([
    ["OS-assigned port", "0", 0],
    ["lowest port", "1", 1],
    ["highest port", "65535", 65535],
  ])("accepts a valid port (%s)", (_case, value, port) => {
    expect(resolveListenPort({ PORT: value }, true)).toBe(port);
  });

  test.each([
    ["one above the highest port", "65536"],
    ["negative", "-1"],
    ["decimal", "80.5"],
    ["words", "abc"],
    ["trailing text", "80abc"],
    ["surrounding spaces", " 80 "],
    ["exponent", "1e3"],
    ["hexadecimal", "0x50"],
    ["leading zeros", "0080"],
    ["only zeros", "00"],
    ["too many digits", "123456"],
  ])("rejects an invalid port (%s)", (_case, value) => {
    expect(() => resolveListenPort({ PORT: value }, true)).toThrow(
      InvalidPortError,
    );
  });

  test("names the value when PORT is invalid", () => {
    expect(() => resolveListenPort({ PORT: "abc" }, true)).toThrow(
      'Invalid PORT "abc": expected an integer from 0 to 65535.',
    );
  });
});

describe("readPortOverride", () => {
  test("returns the value of PORT", () => {
    expect(readPortOverride({ PORT: "8080" })).toBe("8080");
  });

  test.each<[string, Record<string, string>]>([
    ["unset", {}],
    ["empty", { PORT: "" }],
    ["only BUN_PORT", { BUN_PORT: "9000" }],
  ])("returns undefined when PORT is not given (%s)", (_case, env) => {
    expect(readPortOverride(env)).toBeUndefined();
  });

  test("does not validate the value", () => {
    expect(readPortOverride({ PORT: "abc" })).toBe("abc");
  });
});

describe("isAddressInUseError", () => {
  test("recognizes the error Bun throws for a port in use", () => {
    const error = Object.assign(new Error("Failed to start server."), {
      code: "EADDRINUSE",
    });

    expect(isAddressInUseError(error)).toBe(true);
  });

  test.each<[string, unknown]>([
    ["another code", Object.assign(new Error("x"), { code: "EACCES" })],
    ["no code", new Error("x")],
    ["a non-error value", "EADDRINUSE"],
    ["null", null],
  ])("rejects %s", (_case, error) => {
    expect(isAddressInUseError(error)).toBe(false);
  });
});
