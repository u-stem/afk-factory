import { describe, expect, test } from "bun:test";

import {
  isEditedByNonUser,
  isForeignHead,
  isRenamedByNonUser,
  isTrustedAssociation,
  isTrustedAuthor,
  isTrustedItemAuthor,
  trustedAssociationsText,
} from "@/server/domain/agent-github";

describe("trustedAssociationsText", () => {
  test("lists the trusted associations for a sentence", () => {
    expect(trustedAssociationsText()).toBe("OWNER, MEMBER or COLLABORATOR");
  });
});

describe("isTrustedItemAuthor", () => {
  const BASE = {
    author: "alice",
    authorType: "User",
    authorAssociation: "MEMBER",
    viewerDidAuthor: false,
  };

  test("trusts a user with a trusted association", () => {
    expect(isTrustedItemAuthor(BASE)).toBe(true);
  });

  test.each(["OWNER", "COLLABORATOR"])("trusts a user of %s", (value) => {
    expect(isTrustedItemAuthor({ ...BASE, authorAssociation: value })).toBe(
      true,
    );
  });

  test.each(["NONE", "CONTRIBUTOR", "FIRST_TIMER", "MANNEQUIN", null])(
    "does not trust a user whose association is %p",
    (value) => {
      expect(isTrustedItemAuthor({ ...BASE, authorAssociation: value })).toBe(
        false,
      );
    },
  );

  test("trusts the user who runs the factory without an association", () => {
    expect(
      isTrustedItemAuthor({
        ...BASE,
        authorAssociation: "NONE",
        viewerDidAuthor: true,
      }),
    ).toBe(true);
  });

  test("does not trust a login that only looks like the viewer's", () => {
    expect(
      isTrustedItemAuthor({
        ...BASE,
        author: "me-2",
        authorAssociation: "NONE",
        viewerDidAuthor: false,
      }),
    ).toBe(false);
  });

  test.each(["Bot", "Organization", "Mannequin", "Something", null])(
    "does not trust an account of type %p even with a trusted association",
    (authorType) => {
      expect(isTrustedItemAuthor({ ...BASE, authorType })).toBe(false);
    },
  );

  test("does not trust a deleted author even with a trusted association", () => {
    expect(isTrustedItemAuthor({ ...BASE, author: null })).toBe(false);
  });
});

describe("isEditedByNonUser", () => {
  test("is false when nobody edited", () => {
    expect(isEditedByNonUser({ bodyEdited: false, editorType: null })).toBe(
      false,
    );
  });

  test("is false when a user edited", () => {
    expect(isEditedByNonUser({ bodyEdited: true, editorType: "User" })).toBe(
      false,
    );
  });

  test.each(["Bot", "Organization", "Mannequin", "Unknown"])(
    "is true when an account of type %s edited",
    (type) => {
      expect(isEditedByNonUser({ bodyEdited: true, editorType: type })).toBe(
        true,
      );
    },
  );

  test("is true when it was edited but nobody is named as the editor", () => {
    expect(isEditedByNonUser({ bodyEdited: true, editorType: null })).toBe(
      true,
    );
  });

  test("is true when a bot is named as the editor but no edit time is given", () => {
    expect(isEditedByNonUser({ bodyEdited: false, editorType: "Bot" })).toBe(
      true,
    );
  });

  test("is false when a user is named as the editor but no edit time is given", () => {
    expect(isEditedByNonUser({ bodyEdited: false, editorType: "User" })).toBe(
      false,
    );
  });
});

describe("isRenamedByNonUser", () => {
  test("is false when the title was never changed", () => {
    expect(
      isRenamedByNonUser({ titleRenamed: false, titleRenamerType: null }),
    ).toBe(false);
  });

  test("is false when a user changed the title", () => {
    expect(
      isRenamedByNonUser({ titleRenamed: true, titleRenamerType: "User" }),
    ).toBe(false);
  });

  test.each(["Bot", "Organization", "Mannequin", "Unknown"])(
    "is true when an account of type %s changed the title",
    (type) => {
      expect(
        isRenamedByNonUser({ titleRenamed: true, titleRenamerType: type }),
      ).toBe(true);
    },
  );

  test("is true when the title was changed but nobody is named", () => {
    expect(
      isRenamedByNonUser({ titleRenamed: true, titleRenamerType: null }),
    ).toBe(true);
  });

  test("is false when nobody changed it, whatever type is given", () => {
    expect(
      isRenamedByNonUser({ titleRenamed: false, titleRenamerType: "Bot" }),
    ).toBe(false);
  });
});

describe("isForeignHead", () => {
  const OWNERS = { author: "alice", viewerLogin: "me" };

  test("is false for a branch in the repository of the pull request", () => {
    expect(
      isForeignHead({ isCrossRepository: false, headOwner: "acme" }, OWNERS),
    ).toBe(false);
  });

  test("is false for a fork owned by the author", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: "alice" }, OWNERS),
    ).toBe(false);
  });

  test("is false for a fork owned by the user", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: "me" }, OWNERS),
    ).toBe(false);
  });

  test("compares the owner without regard to case", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: "ALICE" }, OWNERS),
    ).toBe(false);
  });

  test("is true for a fork owned by someone else", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: "mallory" }, OWNERS),
    ).toBe(true);
  });

  test("is true for a fork owned by an organization", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: "evil-org" }, OWNERS),
    ).toBe(true);
  });

  test("is true for a fork whose owner is unknown", () => {
    expect(
      isForeignHead({ isCrossRepository: true, headOwner: null }, OWNERS),
    ).toBe(true);
  });

  test("is true for a fork when the author account is gone", () => {
    expect(
      isForeignHead(
        { isCrossRepository: true, headOwner: "alice" },
        { author: null, viewerLogin: "me" },
      ),
    ).toBe(true);
  });

  test("is false for a branch in the repository even when the owner is unknown", () => {
    expect(
      isForeignHead({ isCrossRepository: false, headOwner: null }, OWNERS),
    ).toBe(false);
  });
});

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
