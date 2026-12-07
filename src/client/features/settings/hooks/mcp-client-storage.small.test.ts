import { afterEach, describe, expect, test } from "bun:test";

import {
  MCP_CLIENT_STORAGE_KEY,
  readSavedMcpClient,
  saveMcpClient,
} from "@/client/features/settings/hooks/mcp-client-storage";
import { DEFAULT_MCP_CLIENT } from "@/client/features/settings/lib/mcp-clients";

const saved = new Map<string, string>();

function stubLocalStorage(storage: Pick<Storage, "getItem" | "setItem">) {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

function stubWorkingStorage() {
  saved.clear();
  stubLocalStorage({
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  });
}

function stubBrokenStorage() {
  stubLocalStorage({
    getItem: () => {
      throw new Error("access denied");
    },
    setItem: () => {
      throw new Error("quota exceeded");
    },
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("readSavedMcpClient", () => {
  test("returns the saved agent", () => {
    stubWorkingStorage();
    saved.set(MCP_CLIENT_STORAGE_KEY, "cursor");

    expect(readSavedMcpClient()).toBe("cursor");
  });

  test("returns the default when nothing is saved", () => {
    stubWorkingStorage();

    expect(readSavedMcpClient()).toBe(DEFAULT_MCP_CLIENT);
  });

  test("returns the default when the saved agent is no longer listed", () => {
    stubWorkingStorage();
    saved.set(MCP_CLIENT_STORAGE_KEY, "windsurf");

    expect(readSavedMcpClient()).toBe(DEFAULT_MCP_CLIENT);
  });

  test("returns the default when the storage cannot be read", () => {
    stubBrokenStorage();

    expect(readSavedMcpClient()).toBe(DEFAULT_MCP_CLIENT);
  });
});

describe("saveMcpClient", () => {
  test("saves the agent", () => {
    stubWorkingStorage();

    saveMcpClient("cline");

    expect(saved.get(MCP_CLIENT_STORAGE_KEY)).toBe("cline");
  });

  test("does not throw when the storage cannot be written", () => {
    stubBrokenStorage();

    expect(() => saveMcpClient("cline")).not.toThrow();
  });
});
