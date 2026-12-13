import { describe, expect, test } from "bun:test";

import {
  isTrustedAssociation,
  isTrustedAuthor,
} from "@/server/domain/agent-github";

describe("isTrustedAssociation", () => {
  test.each(["OWNER", "MEMBER", "COLLABORATOR"])("%s is trusted", (value) => {
    expect(isTrustedAssociation(value)).toBe(true);
  });

  test.each([
    "CONTRIBUTOR",
    "FIRST_TIME_CONTRIBUTOR",
    "FIRST_TIMER",
    "MANNEQUIN",
    "NONE",
  ])("%s is not trusted", (value) => {
    expect(isTrustedAssociation(value)).toBe(false);
  });

  test("a value the code does not know is not trusted", () => {
    expect(isTrustedAssociation("MAINTAINER")).toBe(false);
  });

  test("a lowercase value is not trusted", () => {
    expect(isTrustedAssociation("owner")).toBe(false);
  });

  test("an empty value is not trusted", () => {
    expect(isTrustedAssociation("")).toBe(false);
  });

  test("a missing value is not trusted", () => {
    expect(isTrustedAssociation(null)).toBe(false);
  });
});

describe("isTrustedAuthor", () => {
  test("an author with a trusted association is trusted", () => {
    expect(
      isTrustedAuthor({ author: "alice", authorAssociation: "MEMBER" }, "me"),
    ).toBe(true);
  });

  test("an author with another association is not trusted", () => {
    expect(
      isTrustedAuthor({ author: "alice", authorAssociation: "NONE" }, "me"),
    ).toBe(false);
  });

  test("an author without an association is not trusted", () => {
    expect(
      isTrustedAuthor({ author: "alice", authorAssociation: null }, "me"),
    ).toBe(false);
  });

  test("the viewer is trusted even with an association that is not trusted", () => {
    expect(
      isTrustedAuthor({ author: "me", authorAssociation: "NONE" }, "me"),
    ).toBe(true);
  });

  test("the viewer is trusted without an association", () => {
    expect(
      isTrustedAuthor({ author: "me", authorAssociation: null }, "me"),
    ).toBe(true);
  });

  test("the viewer is matched without regard to case", () => {
    expect(
      isTrustedAuthor({ author: "ME", authorAssociation: "NONE" }, "me"),
    ).toBe(true);
  });

  test("a login that only resembles the viewer's is not trusted", () => {
    expect(
      isTrustedAuthor({ author: "me-2", authorAssociation: "NONE" }, "me"),
    ).toBe(false);
  });

  test("a bot named like the viewer is not trusted", () => {
    expect(
      isTrustedAuthor({ author: "app/me", authorAssociation: "NONE" }, "me"),
    ).toBe(false);
  });

  test("a bot is not trusted by its association", () => {
    expect(
      isTrustedAuthor(
        { author: "app/dependabot", authorAssociation: "CONTRIBUTOR" },
        "me",
      ),
    ).toBe(false);
  });

  test("a bot is not trusted even with a trusted association", () => {
    expect(
      isTrustedAuthor(
        { author: "app/acme-bot", authorAssociation: "MEMBER" },
        "me",
      ),
    ).toBe(false);
  });

  test("a deleted author is not trusted even with a trusted association", () => {
    expect(
      isTrustedAuthor({ author: null, authorAssociation: "OWNER" }, "me"),
    ).toBe(false);
  });
});
