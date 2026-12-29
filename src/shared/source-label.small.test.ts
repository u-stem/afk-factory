import { describe, expect, test } from "bun:test";

import {
  issueReference,
  issueReferenceParts,
  sourceLabel,
} from "@/shared/source-label";

describe("sourceLabel", () => {
  test.each([
    ["screen", "ui", null],
    ["phone", "phone", "登録したデバイス"],
    ["MCP", "mcp", "MCP"],
    ["CLI", "cli", "CLI"],
    ["GitHub Issue", "github_issue", "GitHub の Issue"],
    ["improvement proposal", "improvement", "再発防止"],
    ["audit", "audit", "監査"],
  ] as const)("names the entry (%s)", (_case, source, label) => {
    expect(sourceLabel(source)).toBe(label);
  });
});

describe("issueReference", () => {
  test("joins the repository and the number of the Issue", () => {
    expect(issueReference({ repository: "acme/blog", number: 12 })).toBe(
      "acme/blog#12",
    );
  });
});

describe("issueReferenceParts", () => {
  test("splits the reference into the owner with its slash, the name and the number", () => {
    expect(
      issueReferenceParts({ repository: "acme/blog", number: 12 }),
    ).toEqual({
      owner: "acme/",
      name: "blog",
      number: "#12",
    });
  });

  test("puts a repository with no slash wholly in the name", () => {
    expect(issueReferenceParts({ repository: "blog", number: 1 })).toEqual({
      owner: "",
      name: "blog",
      number: "#1",
    });
  });

  test("makes the same text as issueReference when it is joined", () => {
    const parts = issueReferenceParts({ repository: "acme/blog", number: 12 });

    expect(`${parts.owner}${parts.name}${parts.number}`).toBe(
      issueReference({ repository: "acme/blog", number: 12 }),
    );
  });
});
