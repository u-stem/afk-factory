import { describe, expect, test } from "bun:test";

import {
  candidateForkNote,
  repositoryInputHint,
  repositoryInputPlaceholder,
} from "@/client/features/products/lib/repository-input";

describe("repositoryInputHint", () => {
  test("shows owner/name and URL examples without owners", () => {
    const hint = repositoryInputHint([]);

    expect(hint).toBe(
      "例: acme/blog-web、https://github.com/acme/blog-web。読めるかどうかを gh で確かめてから登録します。",
    );
  });

  test("names the only owner that a name alone is searched under", () => {
    const hint = repositoryInputHint(["kumo-labs"]);

    expect(hint).toBe(
      "例: blog-web、acme/blog-web、https://github.com/acme/blog-web。名前だけなら kumo-labs から探します。",
    );
  });

  test("counts the owners that a name alone is searched under", () => {
    const hint = repositoryInputHint(["kumo-labs", "acme"]);

    expect(hint).toBe(
      "例: blog-web、acme/blog-web、https://github.com/acme/blog-web。名前だけなら、登録した 2 件の owner から探します。",
    );
  });
});

describe("repositoryInputPlaceholder", () => {
  test("asks for owner/name or a URL without owners", () => {
    const placeholder = repositoryInputPlaceholder([]);

    expect(placeholder).toBe("owner/name または GitHub の URL");
  });

  test("also asks for a name alone with owners", () => {
    const placeholder = repositoryInputPlaceholder(["acme"]);

    expect(placeholder).toBe("名前、owner/name、または URL");
  });
});

describe("candidateForkNote", () => {
  test("names the parent of a fork", () => {
    const note = candidateForkNote({ isFork: true, parent: "acme/blog-web" });

    expect(note).toBe("acme/blog-web のフォーク");
  });

  test("says fork alone when gh does not return the parent", () => {
    const note = candidateForkNote({ isFork: true, parent: null });

    expect(note).toBe("フォーク");
  });

  test("adds nothing for a repository that is not a fork", () => {
    const note = candidateForkNote({ isFork: false, parent: null });

    expect(note).toBeUndefined();
  });
});
