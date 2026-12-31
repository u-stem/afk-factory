import { describe, expect, test } from "bun:test";

import { gitBlobId, gitObjectId } from "@/server/infrastructure/git/blob-id";

const SHA1_LENGTH = 40;
const SHA256_LENGTH = 64;

describe("gitBlobId", () => {
  test("gives the id git gives a text blob", () => {
    expect(gitBlobId(new TextEncoder().encode("hello\n"), SHA1_LENGTH)).toBe(
      "ce013625030ba8dba906f756967f9e9ca394464a",
    );
  });

  test("gives the id git gives an empty blob", () => {
    expect(gitBlobId(new Uint8Array(), SHA1_LENGTH)).toBe(
      "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
    );
  });

  test("hashes bytes that are not text as they are", () => {
    expect(gitBlobId(Uint8Array.of(0xff, 0x00, 0x61), SHA1_LENGTH)).toBe(
      "0a853c868c31f8e9991aa72662ad9eab6eabbc6b",
    );
  });

  test("uses SHA-256 for an object id of 64 characters", () => {
    expect(gitBlobId(new Uint8Array(), SHA256_LENGTH)).toBe(
      "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
    );
  });
});

describe("gitObjectId", () => {
  test("gives the id git gives an empty tree", () => {
    expect(gitObjectId("tree", new Uint8Array(), SHA1_LENGTH)).toBe(
      "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    );
  });
});
