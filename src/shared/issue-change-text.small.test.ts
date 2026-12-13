import { describe, expect, test } from "bun:test";

import { ISSUE_COMMENT_READ_LIMIT } from "@/server/domain/issue-change";
import {
  ISSUE_CHANGE_ACK_LABEL,
  ISSUE_CHANGE_LINK_LABEL,
  ISSUE_CHANGED_ROW_TEXT,
  ISSUE_COMMENT_COUNT_CAP,
  issueChangeHint,
  issueChangeNotice,
  issueChangeSummary,
  issueChangeTitle,
} from "@/shared/issue-change-text";

const EDIT = {
  bodyEditedAt: "2026-12-10T09:00:00.000Z",
  newComments: 0,
  latestAt: "2026-12-10T09:00:00.000Z",
};
const COMMENTS = {
  bodyEditedAt: null,
  newComments: 2,
  latestAt: "2026-12-10T10:00:00.000Z",
};
const BOTH = { ...COMMENTS, bodyEditedAt: "2026-12-10T09:00:00.000Z" };

describe("ISSUE_COMMENT_COUNT_CAP", () => {
  test("is the number of comments that the server reads", () => {
    expect(ISSUE_COMMENT_COUNT_CAP).toBe(ISSUE_COMMENT_READ_LIMIT);
  });
});

describe("the names of the operations", () => {
  test("names the button", () => {
    expect(ISSUE_CHANGE_ACK_LABEL).toBe("確認済みにする");
  });

  test("names the link", () => {
    expect(ISSUE_CHANGE_LINK_LABEL).toBe("GitHub で開く");
  });
});

describe("issueChangeSummary", () => {
  test("tells an edit of the body", () => {
    expect(issueChangeSummary(EDIT)).toBe("本文が編集されました");
  });

  test("tells new comments with their number", () => {
    expect(issueChangeSummary(COMMENTS)).toBe("新しいコメントが 2 件あります");
  });

  test("tells an edit and new comments in one sentence", () => {
    expect(issueChangeSummary(BOTH)).toBe(
      "本文が編集され、新しいコメントが 2 件あります",
    );
  });

  test("tells one comment", () => {
    expect(issueChangeSummary({ ...COMMENTS, newComments: 1 })).toBe(
      "新しいコメントが 1 件あります",
    );
  });

  test("tells that there are at least as many comments as the server counts", () => {
    expect(
      issueChangeSummary({ ...COMMENTS, newComments: ISSUE_COMMENT_COUNT_CAP }),
    ).toBe("新しいコメントが 100 件以上あります");
  });

  test("tells the count just under the cap as it is", () => {
    expect(issueChangeSummary({ ...COMMENTS, newComments: 99 })).toBe(
      "新しいコメントが 99 件あります",
    );
  });
});

describe("issueChangeNotice", () => {
  test("puts new comments after the source in the title", () => {
    expect(issueChangeNotice(COMMENTS, "edit").title).toBe(
      "元の Issue に新しいコメントが 2 件あります",
    );
  });

  test("puts the summary after the source in the title", () => {
    expect(issueChangeNotice(EDIT, "edit").title).toBe(
      "元の Issue の本文が編集されました",
    );
  });

  test("puts the summary of both in the title", () => {
    expect(issueChangeNotice(BOTH, "edit").title).toBe(
      "元の Issue の本文が編集され、新しいコメントが 2 件あります",
    );
  });

  test("tells that the description is not updated, and to edit it", () => {
    expect(issueChangeNotice(EDIT, "edit").detail).toBe(
      "作業項目の説明は自動では変わりません。取り込むときは、説明を編集してください。",
    );
  });

  test("tells to send a request for an item in review", () => {
    expect(issueChangeNotice(EDIT, "request").detail).toBe(
      "作業項目の説明は自動では変わりません。取り込むときは、「修正依頼・質問」で伝えてください。",
    );
  });

  test("tells to redo the item before editing it", () => {
    expect(issueChangeNotice(EDIT, "redo").detail).toBe(
      "作業項目の説明は自動では変わりません。取り込むときは、やり直してから説明を編集してください。",
    );
  });
});

describe("issueChangeTitle", () => {
  test("tells an edit of the body after the source", () => {
    expect(issueChangeTitle({ bodyEdited: true, newComments: 0 })).toBe(
      "元の Issue の本文が編集されました",
    );
  });

  test("tells new comments after the source", () => {
    expect(issueChangeTitle({ bodyEdited: false, newComments: 2 })).toBe(
      "元の Issue に新しいコメントが 2 件あります",
    );
  });

  test("tells an edit and new comments in one sentence", () => {
    expect(issueChangeTitle({ bodyEdited: true, newComments: 2 })).toBe(
      "元の Issue の本文が編集され、新しいコメントが 2 件あります",
    );
  });

  test("says the same as the title of the notice in the detail", () => {
    expect(issueChangeTitle({ bodyEdited: true, newComments: 2 })).toBe(
      issueChangeNotice(BOTH, "edit").title,
    );
  });

  test("tells that there are at least as many comments as the server counts", () => {
    expect(
      issueChangeTitle({
        bodyEdited: false,
        newComments: ISSUE_COMMENT_COUNT_CAP,
      }),
    ).toBe("元の Issue に新しいコメントが 100 件以上あります");
  });
});

describe("ISSUE_CHANGED_ROW_TEXT", () => {
  test("tells that the Issue changed, in a short sentence for the row", () => {
    expect(ISSUE_CHANGED_ROW_TEXT).toBe("元の Issue が変わりました");
  });
});

describe("issueChangeHint", () => {
  test("tells the summary and how to acknowledge", () => {
    expect(issueChangeHint(BOTH, "afkctl mark-issue-seen 16")).toBe(
      "元の Issue は、本文が編集され、新しいコメントが 2 件あります。確認したら: afkctl mark-issue-seen 16",
    );
  });
});
