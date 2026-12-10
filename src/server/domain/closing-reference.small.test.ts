import { describe, expect, test } from "bun:test";

import { closingSections } from "@/server/domain/closing-reference";

const ISSUE = { repository: "acme/blog", number: 27 };

describe("closingSections", () => {
  test("closes the Issue by its number when the pull request is in the same repository", () => {
    expect(closingSections("本文", ISSUE, "acme/blog")).toEqual(["Closes #27"]);
  });

  test("compares the repositories without regard to case", () => {
    expect(closingSections("本文", ISSUE, "Acme/Blog")).toEqual(["Closes #27"]);
  });

  test("names the repository of the Issue when the pull request is in another one", () => {
    expect(closingSections("本文", ISSUE, "acme/news")).toEqual([
      "Closes acme/blog#27",
    ]);
  });

  test("adds nothing when the body already has the line", () => {
    expect(
      closingSections("本文\n\nCloses #27\n\n続き", ISSUE, "acme/blog"),
    ).toEqual([]);
  });

  test("finds the line in a body with CRLF line endings", () => {
    expect(
      closingSections("本文\r\n\r\nCloses #27\r\n", ISSUE, "acme/blog"),
    ).toEqual([]);
  });

  test("finds the line with spaces around it", () => {
    expect(
      closingSections("本文\n  Closes #27  \n", ISSUE, "acme/blog"),
    ).toEqual([]);
  });

  test("adds the line when the body only mentions the same words in a sentence", () => {
    expect(
      closingSections("This Closes #27 maybe", ISSUE, "acme/blog"),
    ).toEqual(["Closes #27"]);
  });

  test("does not take a line that closes another Issue for the line", () => {
    expect(closingSections("Closes #270", ISSUE, "acme/blog")).toEqual([
      "Closes #27",
    ]);
  });
});
