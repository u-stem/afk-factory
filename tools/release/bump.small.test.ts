import { describe, expect, test } from "bun:test";

import { bumpOf, type Commit, nextVersion } from "./bump";

function commit(subject: string, body = "", isMerge = false): Commit {
  return { subject, body, isMerge };
}

describe("bumpOf", () => {
  test("is a patch for a fix", () => {
    expect(bumpOf([commit("fix: stop the leak")], 1)).toBe("patch");
  });

  test.each([
    "refactor: split a file",
    "docs: explain the rule",
    "chore: update a pin",
    "test: pin a case",
    "perf: read once",
    "Update the readme",
    "feature: not a conventional type",
    "",
  ])("is a patch for %j", (subject) => {
    expect(bumpOf([commit(subject)], 1)).toBe("patch");
  });

  test("is a minor for a feat", () => {
    expect(bumpOf([commit("feat: add a screen")], 1)).toBe("minor");
  });

  test("is a minor for a feat with a scope", () => {
    expect(bumpOf([commit("feat(cli): add a command")], 1)).toBe("minor");
  });

  test("reads the type without regard to case", () => {
    expect(bumpOf([commit("Feat: add a screen")], 1)).toBe("minor");
  });

  test("is a major for a breaking change marked in the subject once the major is 1 or more", () => {
    expect(bumpOf([commit("refactor!: rename the table")], 1)).toBe("major");
  });

  test("is a major for a breaking change with a scope marked in the subject", () => {
    expect(bumpOf([commit("fix(db)!: drop a column")], 3)).toBe("major");
  });

  test("is a major for a BREAKING CHANGE footer", () => {
    expect(
      bumpOf(
        [commit("fix: change a format", "Body.\n\nBREAKING CHANGE: x")],
        1,
      ),
    ).toBe("major");
  });

  test("is a major for a BREAKING-CHANGE footer", () => {
    expect(
      bumpOf([commit("fix: change a format", "BREAKING-CHANGE: x")], 1),
    ).toBe("major");
  });

  test("does not read BREAKING CHANGE in the middle of a line", () => {
    expect(
      bumpOf([commit("fix: a", "This is not a BREAKING CHANGE: really")], 1),
    ).toBe("patch");
  });

  test("is a minor for a breaking change while the major is 0", () => {
    expect(bumpOf([commit("refactor!: rename the table")], 0)).toBe("minor");
  });

  test("takes the largest bump of all the commits", () => {
    expect(
      bumpOf([commit("fix: a"), commit("feat: b"), commit("docs: c")], 1),
    ).toBe("minor");
  });

  test("lets a breaking change win over a feat", () => {
    expect(bumpOf([commit("feat: b"), commit("fix!: a")], 1)).toBe("major");
  });

  test("skips merge commits", () => {
    expect(
      bumpOf([commit("feat: merge title", "BREAKING CHANGE: x", true)], 1),
    ).toBe("patch");
  });

  test("is a patch for a range without any commit to classify", () => {
    expect(bumpOf([], 1)).toBe("patch");
  });
});

describe("nextVersion", () => {
  const PREVIOUS = { major: 1, minor: 4, patch: 7 };

  test("raises the patch", () => {
    expect(nextVersion(PREVIOUS, [commit("fix: a")])).toEqual({
      major: 1,
      minor: 4,
      patch: 8,
    });
  });

  test("raises the minor and resets the patch", () => {
    expect(nextVersion(PREVIOUS, [commit("feat: a")])).toEqual({
      major: 1,
      minor: 5,
      patch: 0,
    });
  });

  test("raises the major and resets the others", () => {
    expect(nextVersion(PREVIOUS, [commit("feat!: a")])).toEqual({
      major: 2,
      minor: 0,
      patch: 0,
    });
  });

  test("raises the minor for a breaking change while the major is 0", () => {
    expect(
      nextVersion({ major: 0, minor: 1, patch: 3 }, [commit("feat!: a")]),
    ).toEqual({ major: 0, minor: 2, patch: 0 });
  });
});
