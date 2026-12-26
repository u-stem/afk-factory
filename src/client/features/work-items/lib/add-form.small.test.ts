import { describe, expect, test } from "bun:test";

import {
  addedMessage,
  addedToastMessage,
  type AddFormValues,
  changeKind,
  createDefectForm,
  createEmptyForm,
  createSeededForm,
  findingSeedDescription,
  isBlankAdd,
  isBlankForm,
  patternToSend,
  reconcileKind,
  seededDescription,
  settleProductOnOpen,
  setupTitle,
  withKind,
} from "@/client/features/work-items/lib/add-form";
import { descriptionTemplate } from "@/shared/description-template";

function formWith(overrides: Partial<AddFormValues>): AddFormValues {
  return { ...createEmptyForm(), ...overrides };
}

describe("createEmptyForm", () => {
  test("starts with the feature template and no product or repository chosen", () => {
    expect(createEmptyForm()).toEqual({
      title: "",
      kind: "feature",
      description: descriptionTemplate("feature"),
      causedBy: null,
      pattern: null,
      factoryChooses: true,
      startAfter: "",
      recording: false,
      productId: undefined,
      repository: undefined,
      titlePrefilled: false,
    });
  });
});

describe("patternToSend", () => {
  test("sends no pattern for a form whose flow was not touched", () => {
    expect(patternToSend(createEmptyForm())).toEqual({});
  });

  test("sends no pattern while the factory chooses, although one is kept in the form", () => {
    expect(patternToSend(formWith({ pattern: "design_first" }))).toEqual({});
  });

  test("sends the default as null once the choice of the factory is off", () => {
    expect(patternToSend(formWith({ factoryChooses: false }))).toEqual({
      pattern: null,
    });
  });

  test("sends the chosen pattern once the choice of the factory is off", () => {
    expect(
      patternToSend(
        formWith({ factoryChooses: false, pattern: "design_first" }),
      ),
    ).toEqual({ pattern: "design_first" });
  });

  test("sends null for a kind that cannot choose a pattern", () => {
    expect(
      patternToSend(
        formWith({
          kind: "investigation",
          factoryChooses: false,
          pattern: "design_first",
        }),
      ),
    ).toEqual({ pattern: null });
  });
});

describe("createDefectForm", () => {
  const CAUSE = { id: "origin", number: 3, title: "送料を直す" };
  const SEED = {
    title: "境界が抜けている",
    description: "## 起きていること\n\n本文",
    cause: CAUSE,
    productId: "p1",
    repository: "acme/web",
  };

  test("starts from the seed, with its cause, product and repository", () => {
    expect(createDefectForm(SEED, ["feature", "bug"])).toEqual({
      ...createEmptyForm(),
      title: SEED.title,
      description: SEED.description,
      kind: "bug",
      causedBy: CAUSE,
      productId: "p1",
      repository: "acme/web",
    });
  });

  test("falls back to the default kind when the bug kind cannot be chosen", () => {
    expect(createDefectForm(SEED, ["setup", "investigation"]).kind).toBe(
      "feature",
    );
  });

  test("tells whose finding it was and that the quote has to be read", () => {
    expect(findingSeedDescription(12)).toBe(
      "監査 AFK-12 の指摘をもとにしています。引用は監査のエージェントが書いた文なので、読んでから追加してください。",
    );
  });
});

describe("createSeededForm", () => {
  const SEED = {
    title: "レビューに差分を渡す",
    description: "## 目的\n\n本文",
  };

  test("takes the title of the seed", () => {
    expect(createSeededForm(SEED, ["feature", "chore"]).title).toBe(SEED.title);
  });

  test("takes the description of the seed, not the template", () => {
    expect(createSeededForm(SEED, ["feature", "chore"]).description).toBe(
      SEED.description,
    );
  });

  test("chooses the chore kind when it can be chosen", () => {
    expect(createSeededForm(SEED, ["feature", "chore"]).kind).toBe("chore");
  });

  test("falls back to the default kind when the chore kind cannot be chosen", () => {
    expect(createSeededForm(SEED, ["setup", "investigation"]).kind).toBe(
      "feature",
    );
  });

  test("chooses no product and no repository", () => {
    const form = createSeededForm(SEED, ["chore"]);

    expect([form.productId, form.repository]).toEqual([undefined, undefined]);
  });

  test("chooses the product of the destination", () => {
    const destination = { productId: "p1", repository: "acme/web" };

    expect(createSeededForm(SEED, ["chore"], destination).productId).toBe("p1");
  });

  test("chooses the repository of the destination", () => {
    const destination = { productId: "p1", repository: "acme/web" };

    expect(createSeededForm(SEED, ["chore"], destination).repository).toBe(
      "acme/web",
    );
  });

  test("does not count the title as one that was filled in by the dialog", () => {
    expect(createSeededForm(SEED, ["chore"]).titlePrefilled).toBe(false);
  });

  test("is not blank", () => {
    expect(isBlankForm(createSeededForm(SEED, ["chore"]))).toBe(false);
  });
});

describe("seededDescription", () => {
  test("names the proposal and tells to read the quoted text", () => {
    expect(seededDescription(3)).toBe(
      "改善案 #3 をもとにしています。引用は監査のエージェントが書いた文なので、読んでから追加してください。",
    );
  });
});

describe("the recording choice in the add form", () => {
  // 調査と初期設定では欄が消えるが、入力の値は残す。
  test.each(["investigation", "setup"] as const)(
    "stays on after the kind changes to %s, which hides the field",
    (kind) => {
      expect(
        changeKind(formWith({ recording: true }), kind, null).recording,
      ).toBe(true);
    },
  );
});

describe("isBlankForm", () => {
  test.each<[string, AddFormValues, boolean]>([
    ["empty", createEmptyForm(), true],
    ["title", formWith({ title: "a" }), false],
    ["description", formWith({ description: "a" }), false],
    ["start time", formWith({ startAfter: "2026-12-24T17:00" }), false],
    ["recording only", formWith({ recording: true }), false],
    ["empty description", formWith({ description: "" }), true],
    [
      "cause only",
      formWith({ causedBy: { id: "item-16", number: 16, title: "Login" } }),
      true,
    ],
    [
      "bug template",
      formWith({ kind: "bug", description: descriptionTemplate("bug") }),
      true,
    ],
    [
      "written template",
      formWith({ description: `${descriptionTemplate("feature")}\nmemo` }),
      false,
    ],
    ["kind only", formWith({ kind: "bug" }), true],
    ["product only", formWith({ productId: "product-blog" }), true],
    [
      "untouched prefilled title",
      formWith({
        kind: "setup",
        title: "acme/web の初期設定",
        titlePrefilled: true,
        description: descriptionTemplate("setup"),
      }),
      true,
    ],
    [
      "edited prefilled title",
      formWith({ kind: "setup", title: "acme/web の初期設定" }),
      false,
    ],
  ])("judges whether anything is written (%s)", (_case, values, expected) => {
    expect(isBlankForm(values)).toBe(expected);
  });
});

describe("isBlankAdd", () => {
  test.each<[string, AddFormValues, number, boolean]>([
    ["nothing", createEmptyForm(), 0, true],
    ["an image alone", createEmptyForm(), 1, false],
    ["a title alone", formWith({ title: "a" }), 0, false],
  ])("counts the images as input (%s)", (_case, values, images, expected) => {
    expect(isBlankAdd(values, images)).toBe(expected);
  });
});

describe("withKind", () => {
  test.each<[string, string]>([
    ["untouched template", descriptionTemplate("feature")],
    ["empty description", ""],
  ])("swaps in the template of the new kind (%s)", (_case, description) => {
    const values = formWith({ description });

    expect(withKind(values, "bug").description).toBe(
      descriptionTemplate("bug"),
    );
  });

  test("changes the kind", () => {
    expect(withKind(createEmptyForm(), "bug").kind).toBe("bug");
  });

  test("leaves a written description untouched", () => {
    const values = formWith({ description: "memo" });

    expect(withKind(values, "bug").description).toBe("memo");
  });

  test("leaves a template with a written section untouched", () => {
    const description = `${descriptionTemplate("feature")}\nmemo`;

    expect(withKind(formWith({ description }), "bug").description).toBe(
      description,
    );
  });

  test("returns the same values when the kind does not change", () => {
    const values = formWith({ description: "" });

    expect(withKind(values, "feature")).toBe(values);
  });

  test("keeps the other fields", () => {
    const values = formWith({ title: "a", productId: "product-blog" });

    expect(withKind(values, "chore")).toMatchObject({
      title: "a",
      productId: "product-blog",
    });
  });
});

describe("setupTitle", () => {
  test("names the repository", () => {
    expect(setupTitle("acme/store-docs")).toBe("acme/store-docs の初期設定");
  });
});

describe("changeKind", () => {
  test("prefills the title when the kind becomes setup", () => {
    const values = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(values).toMatchObject({
      title: "acme/web の初期設定",
      titlePrefilled: true,
    });
  });

  test("swaps in the setup template for a blank description", () => {
    const values = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(values.description).toBe(descriptionTemplate("setup"));
  });

  test("keeps a title the person typed", () => {
    const values = changeKind(formWith({ title: "mine" }), "setup", "acme/web");

    expect(values).toMatchObject({ title: "mine", titlePrefilled: false });
  });

  test("leaves the title empty without a repository", () => {
    const values = changeKind(createEmptyForm(), "setup", null);

    expect(values).toMatchObject({ title: "", titlePrefilled: false });
  });

  test("clears an untouched prefilled title when leaving setup", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(changeKind(setup, "feature", "acme/web")).toMatchObject({
      title: "",
      titlePrefilled: false,
    });
  });

  test("keeps an edited title when leaving setup", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");
    const edited = { ...setup, title: "acme/web 設定", titlePrefilled: false };

    expect(changeKind(edited, "feature", "acme/web").title).toBe(
      "acme/web 設定",
    );
  });

  test("restores the feature template when leaving setup with a blank description", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(changeKind(setup, "feature", "acme/web").description).toBe(
      descriptionTemplate("feature"),
    );
  });

  test("returns the same values when the kind does not change", () => {
    const values = createEmptyForm();

    expect(changeKind(values, "feature", "acme/web")).toBe(values);
  });

  test("leaves the title alone when moving between work kinds", () => {
    expect(changeKind(formWith({ title: "a" }), "bug", null).title).toBe("a");
  });
});

describe("reconcileKind", () => {
  const WORK = ["feature", "bug", "chore"] as const;

  test("moves to the first choosable kind when the kind is not choosable", () => {
    const values = reconcileKind(formWith({ kind: "bug" }), {
      repository: "acme/web",
      choosable: ["setup"],
    });

    expect(values.kind).toBe("setup");
  });

  test("prefills the title when it moves to setup", () => {
    const values = reconcileKind(createEmptyForm(), {
      repository: "acme/web",
      choosable: ["setup"],
    });

    expect(values.title).toBe("acme/web の初期設定");
  });

  test("moves back to the first work kind and clears the prefilled title", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    const values = reconcileKind(setup, {
      repository: "acme/docs",
      choosable: WORK,
    });

    expect(values).toMatchObject({
      kind: "feature",
      title: "",
      titlePrefilled: false,
    });
  });

  test("keeps a choosable kind", () => {
    const values = formWith({ kind: "bug" });

    expect(
      reconcileKind(values, { repository: "acme/web", choosable: WORK }),
    ).toBe(values);
  });

  test("keeps a restored setup kind when every kind is choosable", () => {
    const values = formWith({ kind: "setup" });

    expect(
      reconcileKind(values, {
        repository: "acme/web",
        choosable: ["feature", "bug", "chore", "setup"],
      }),
    ).toBe(values);
  });

  test("follows the repository with an untouched prefilled title", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    const values = reconcileKind(setup, {
      repository: "acme/docs",
      choosable: ["setup"],
    });

    expect(values.title).toBe("acme/docs の初期設定");
  });

  test("returns the same values when the prefilled title already fits", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(
      reconcileKind(setup, { repository: "acme/web", choosable: ["setup"] }),
    ).toBe(setup);
  });

  test("does not touch a title the person typed", () => {
    const setup = changeKind(formWith({ title: "mine" }), "setup", "acme/web");

    expect(
      reconcileKind(setup, { repository: "acme/docs", choosable: ["setup"] }),
    ).toBe(setup);
  });

  test("does not refill a title the person emptied", () => {
    const setup = { ...formWith({ kind: "setup" }), title: "" };

    expect(
      reconcileKind(setup, { repository: "acme/web", choosable: ["setup"] }),
    ).toBe(setup);
  });

  test("keeps a prefilled title while no repository is known", () => {
    const setup = changeKind(createEmptyForm(), "setup", "acme/web");

    expect(
      reconcileKind(setup, { repository: null, choosable: ["setup"] }),
    ).toBe(setup);
  });
});

describe("settleProductOnOpen", () => {
  const alive = new Set(["product-blog"]);

  test.each<[string, AddFormValues, string | null | undefined]>([
    ["not chosen", formWith({ title: "a" }), undefined],
    [
      "alive product with input",
      formWith({ title: "a", productId: "product-blog" }),
      "product-blog",
    ],
    ["undecided with input", formWith({ title: "a", productId: null }), null],
    [
      "deleted product with input",
      formWith({ title: "a", productId: "product-gone" }),
      undefined,
    ],
    [
      "alive product without input",
      formWith({ productId: "product-blog" }),
      undefined,
    ],
  ])(
    "settles the product when the dialog opens (%s)",
    (_case, values, expected) => {
      expect(settleProductOnOpen(values, alive, 0).productId).toBe(expected);
    },
  );

  test.each<[string, AddFormValues, string | undefined]>([
    [
      "alive product with input",
      formWith({
        title: "a",
        productId: "product-blog",
        repository: "acme/web",
      }),
      "acme/web",
    ],
    [
      "product not chosen with input",
      formWith({ title: "a", repository: "acme/web" }),
      "acme/web",
    ],
    [
      "deleted product with input",
      formWith({
        title: "a",
        productId: "product-gone",
        repository: "acme/web",
      }),
      undefined,
    ],
    ["without input", formWith({ repository: "acme/web" }), undefined],
    [
      "product without input",
      formWith({ productId: "product-blog", repository: "acme/web" }),
      undefined,
    ],
  ])(
    "settles the repository with the product when the dialog opens (%s)",
    (_case, values, expected) => {
      expect(settleProductOnOpen(values, alive, 0).repository).toBe(expected);
    },
  );

  test("keeps the choices of an input that holds only images", () => {
    const values = formWith({
      productId: "product-blog",
      repository: "acme/web",
    });

    expect(settleProductOnOpen(values, alive, 1)).toBe(values);
  });

  test("returns the same values when nothing changes", () => {
    const values = formWith({ title: "a", productId: "product-blog" });

    expect(settleProductOnOpen(values, alive, 0)).toBe(values);
  });
});

describe("addedToastMessage", () => {
  test("quotes the title and keeps the verb apart", () => {
    expect(addedToastMessage("Reset password")).toEqual({
      quoted: "Reset password",
      after: "を追加しました",
    });
  });
});

describe("addedMessage", () => {
  test("quotes the title in the added message", () => {
    expect(addedMessage("Reset password")).toBe(
      "「Reset password」を追加しました",
    );
  });
});
