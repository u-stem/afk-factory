import { describe, expect, test } from "bun:test";

import {
  type AddFormValues,
  createEmptyForm,
} from "@/client/features/work-items/lib/add-form";
import {
  judgeEarlierAdd,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/lib/draft";
import type { DraftRead } from "@/client/lib/draft";
import { descriptionTemplate } from "@/shared/description-template";

function draftOf(value: unknown): string {
  return JSON.stringify(value);
}

const SAVED = {
  title: "Title",
  kind: "bug",
  description: "Body",
};

const { title: _title, ...withoutTitle } = SAVED;
const { kind: _kind, ...withoutKind } = SAVED;

describe("parseDraft", () => {
  test("restores the saved input", () => {
    expect(parseDraft(draftOf(SAVED))).toEqual({
      title: "Title",
      kind: "bug",
      description: "Body",
      causedBy: null,
      pattern: null,
      factoryChooses: true,
      startAfter: "",
      recording: false,
      docker: false,
      productId: undefined,
      repository: undefined,
      titlePrefilled: false,
    });
  });

  test("restores the Docker choice that was turned on", () => {
    const values = {
      ...createEmptyForm(),
      kind: "setup",
      docker: true,
    } as const;

    expect(parseDraft(serializeDraft(values))?.docker).toBe(true);
  });

  test("restores the recording choice that was turned on, even without other input", () => {
    const values = { ...createEmptyForm(), recording: true };

    expect(parseDraft(serializeDraft(values))?.recording).toBe(true);
  });

  test("restores the start time that was set", () => {
    const values = {
      ...createEmptyForm(),
      title: "Title",
      startAfter: "2026-12-24T17:00",
    };

    expect(parseDraft(serializeDraft(values) ?? null)?.startAfter).toBe(
      "2026-12-24T17:00",
    );
  });

  test("restores the pattern that was chosen", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, pattern: "design_first" }))?.pattern,
    ).toBe("design_first");
  });

  test("reads a draft without a pattern as no pattern", () => {
    expect(parseDraft(draftOf(SAVED))?.pattern).toBeNull();
  });

  test("reads a pattern that is not one as no pattern", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, pattern: "epic" }))?.pattern,
    ).toBeNull();
  });

  test("restores the cause that was chosen", () => {
    const causedBy = { id: "item-16", number: 16, title: "Login" };

    expect(parseDraft(draftOf({ ...SAVED, causedBy }))?.causedBy).toEqual(
      causedBy,
    );
  });

  test("reads a draft that chose no cause", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, causedBy: null }))?.causedBy,
    ).toBeNull();
  });

  test("finds no draft when the cause has an unknown field", () => {
    expect(
      parseDraft(
        draftOf({
          ...SAVED,
          causedBy: { id: "item-16", number: 16, title: "Login", note: "x" },
        }),
      ),
    ).toBeUndefined();
  });

  test.each([
    ["nothing saved", null],
    ["broken JSON", "{"],
    ["missing field", draftOf(withoutTitle)],
    ["missing kind", draftOf(withoutKind)],
    ["not an object", draftOf("text")],
    ["unknown field", draftOf({ ...SAVED, priority: "high" })],
  ])("finds no draft (%s)", (_case, saved) => {
    expect(parseDraft(saved)).toBeUndefined();
  });

  test("falls back to the default kind for an unknown kind", () => {
    expect(parseDraft(draftOf({ ...SAVED, kind: "task" }))?.kind).toBe(
      "feature",
    );
  });

  test.each<[string, string | null]>([
    ["undecided", null],
    ["product", "product-blog"],
  ])("restores the chosen product (%s)", (_case, productId) => {
    expect(parseDraft(draftOf({ ...SAVED, productId }))?.productId).toBe(
      productId,
    );
  });

  test("reads a draft without a product as not chosen", () => {
    expect(parseDraft(draftOf(SAVED))?.productId).toBeUndefined();
  });

  test.each<[string, string | null]>([
    ["none", null],
    ["repository", "acme/web"],
  ])("restores the chosen repository (%s)", (_case, repository) => {
    expect(parseDraft(draftOf({ ...SAVED, repository }))?.repository).toBe(
      repository,
    );
  });

  test("restores an old draft with an empty description as it was", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, description: "" }))?.description,
    ).toBe("");
  });

  test("reads a draft without a repository as not chosen", () => {
    expect(parseDraft(draftOf(SAVED))?.repository).toBeUndefined();
  });

  test("restores a title that is still the prefilled one", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, titlePrefilled: true }))?.titlePrefilled,
    ).toBe(true);
  });

  test("reads a draft without the mark as an edited title", () => {
    expect(parseDraft(draftOf(SAVED))?.titlePrefilled).toBe(false);
  });
});

describe("the pattern in the draft", () => {
  test("restores the pattern that was chosen", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, pattern: "design_first" }))?.pattern,
    ).toBe("design_first");
  });

  test("reads a draft without a pattern as no pattern", () => {
    expect(parseDraft(draftOf(SAVED))?.pattern).toBeNull();
  });

  test("reads a pattern that is not one as no pattern", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, pattern: "epic" }))?.pattern,
    ).toBeNull();
  });

  test("writes the pattern that was chosen", () => {
    expect(
      JSON.parse(
        serializeDraft({
          ...createEmptyForm(),
          title: "t",
          pattern: "design_first",
        }) ?? "{}",
      ),
    ).toMatchObject({ pattern: "design_first" });
  });

  test("reads a chosen pattern without the state of the factory's choice as chosen by a human", () => {
    expect(
      parseDraft(draftOf({ ...SAVED, pattern: "design_first" }))
        ?.factoryChooses,
    ).toBe(false);
  });

  test.each<[AddFormValues["pattern"], boolean]>([
    [null, true],
    [null, false],
    ["design_first", true],
    ["design_first", false],
  ])(
    "brings back the pattern %p with the factory's choice %p",
    (pattern, factoryChooses) => {
      const restored = parseDraft(
        serializeDraft({
          ...createEmptyForm(),
          title: "t",
          pattern,
          factoryChooses,
        }),
      );

      expect([restored?.pattern, restored?.factoryChooses]).toEqual([
        pattern,
        factoryChooses,
      ]);
    },
  );

  test("writes no pattern when none was chosen", () => {
    expect(
      JSON.parse(serializeDraft({ ...createEmptyForm(), title: "t" }) ?? "{}"),
    ).not.toHaveProperty("pattern");
  });
});

describe("serializeDraft", () => {
  test("saves the title, kind and description without a product that was not chosen", () => {
    const values = { ...createEmptyForm(), title: "Title" };
    expect(serializeDraft(values)).toBe(
      draftOf({ title: "Title", kind: "feature", description: "" }),
    );
  });

  test("saves nothing for a blank form", () => {
    expect(serializeDraft(createEmptyForm())).toBeNull();
  });

  test("saves nothing for a form whose description is still the template of another kind", () => {
    const values = {
      ...createEmptyForm(),
      kind: "bug" as const,
      description: descriptionTemplate("bug"),
    };

    expect(serializeDraft(values)).toBeNull();
  });

  test("saves a chosen product", () => {
    const values = { ...createEmptyForm(), title: "Title", productId: null };

    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "Title",
        kind: "feature",
        description: "",
        productId: null,
      }),
    );
  });

  test("saves a chosen repository", () => {
    const values = {
      ...createEmptyForm(),
      title: "Title",
      repository: "acme/web",
    };

    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "Title",
        kind: "feature",
        description: "",
        repository: "acme/web",
      }),
    );
  });

  test("saves a chosen cause", () => {
    const causedBy = { id: "item-16", number: 16, title: "Login" };
    const values = { ...createEmptyForm(), title: "Title", causedBy };

    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "Title",
        kind: "feature",
        description: "",
        causedBy,
      }),
    );
  });

  test("saves the cause without the status of the row it was chosen from", () => {
    const row = {
      id: "item-16",
      number: 16,
      title: "Login",
      status: "done",
    };
    const values = { ...createEmptyForm(), title: "Title", causedBy: row };

    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "Title",
        kind: "feature",
        description: "",
        causedBy: { id: "item-16", number: 16, title: "Login" },
      }),
    );
  });

  test("saves nothing when only a cause is chosen", () => {
    expect(
      serializeDraft({
        ...createEmptyForm(),
        causedBy: { id: "item-16", number: 16, title: "Login" },
      }),
    ).toBeNull();
  });

  test("saves that the title is still the prefilled one", () => {
    const values = {
      ...createEmptyForm(),
      kind: "setup" as const,
      title: "acme/web の初期設定",
      titlePrefilled: true,
      description: "Body",
    };

    expect(serializeDraft(values)).toBe(
      draftOf({
        title: "acme/web の初期設定",
        kind: "setup",
        description: "Body",
        titlePrefilled: true,
      }),
    );
  });

  test("saves nothing for an untouched prefilled title and template", () => {
    const values = {
      ...createEmptyForm(),
      kind: "setup" as const,
      title: "acme/web の初期設定",
      titlePrefilled: true,
      description: descriptionTemplate("setup"),
    };

    expect(serializeDraft(values)).toBeNull();
  });

  test("saves nothing when only a product is chosen", () => {
    expect(
      serializeDraft({ ...createEmptyForm(), productId: "product-blog" }),
    ).toBeNull();
  });
});

describe("resolveOnOpen", () => {
  const typed = { ...createEmptyForm(), title: "typed" };
  const other = { ...createEmptyForm(), title: "other tab" };
  const blank = createEmptyForm();

  test.each<[string, DraftRead<AddFormValues>, typeof typed, string]>([
    ["differing draft", { kind: "draft", values: other }, typed, "other tab"],
    ["same draft", { kind: "draft", values: typed }, typed, "typed"],
    ["none with typed input", { kind: "none" }, typed, ""],
    ["none with blank input", { kind: "none" }, blank, ""],
    ["unavailable with typed input", { kind: "unavailable" }, typed, "typed"],
  ])("shows the expected title (%s)", (_name, read, current, expected) => {
    expect(resolveOnOpen(read, current).title).toBe(expected);
  });

  test("keeps the same object when the draft matches", () => {
    const same = { ...typed };
    expect(resolveOnOpen({ kind: "draft", values: same }, typed)).toBe(typed);
  });

  test("keeps the same object when storage is unavailable", () => {
    expect(resolveOnOpen({ kind: "unavailable" }, typed)).toBe(typed);
  });

  test("keeps the same object when no draft exists and the input is blank", () => {
    expect(resolveOnOpen({ kind: "none" }, blank)).toBe(blank);
  });

  test("keeps the same object when no draft exists and the description is an old empty one", () => {
    const old = { ...createEmptyForm(), description: "" };

    expect(resolveOnOpen({ kind: "none" }, old)).toBe(old);
  });

  test("replaces typed input with an empty form when no draft exists", () => {
    expect(resolveOnOpen({ kind: "none" }, typed)).toEqual(createEmptyForm());
  });
});

describe("judgeEarlierAdd", () => {
  const NO_PRODUCTS = new Set<string>();
  const NO_IMAGES = {
    currentImages: [],
    submittedImages: [],
    discardsImages: false,
  };
  const submitted = { ...createEmptyForm(), title: "added" };
  const edited = { ...createEmptyForm(), title: "added and edited" };
  const storedSubmitted: DraftRead<AddFormValues> = {
    kind: "draft",
    values: submitted,
  };
  const storedEdited: DraftRead<AddFormValues> = {
    kind: "draft",
    values: edited,
  };

  test.each<[string, DraftRead<AddFormValues>]>([
    ["draft still the submitted input", storedSubmitted],
    ["no draft", { kind: "none" }],
    ["storage unavailable", { kind: "unavailable" }],
  ])(
    "takes the success into an open dialog still showing the submitted input (%s)",
    (_case, stored) => {
      const outcome = judgeEarlierAdd({
        open: true,
        current: { ...submitted },
        stored,
        submitted,
        ...NO_IMAGES,
        aliveProductIds: NO_PRODUCTS,
      });

      expect(outcome).toBe("adopt");
    },
  );

  test.each<[string, boolean, typeof submitted]>([
    ["open and edited since", true, edited],
    ["closed with the submitted input", false, submitted],
  ])(
    "clears only the draft when it still holds the submitted input (%s)",
    (_case, open, current) => {
      const outcome = judgeEarlierAdd({
        open,
        current,
        stored: storedSubmitted,
        submitted,
        ...NO_IMAGES,
        aliveProductIds: NO_PRODUCTS,
      });

      expect(outcome).toBe("clearDraft");
    },
  );

  test.each<[string, DraftRead<AddFormValues>]>([
    ["draft edited", storedEdited],
    ["no draft", { kind: "none" }],
    ["storage unavailable", { kind: "unavailable" }],
  ])("leaves an edited input and its draft alone (%s)", (_case, stored) => {
    const outcome = judgeEarlierAdd({
      open: true,
      current: edited,
      stored,
      submitted,
      ...NO_IMAGES,
      aliveProductIds: NO_PRODUCTS,
    });

    expect(outcome).toBe("keep");
  });

  test("does nothing when the dialog is closed and no draft is stored", () => {
    const outcome = judgeEarlierAdd({
      open: false,
      current: submitted,
      stored: { kind: "none" },
      submitted,
      ...NO_IMAGES,
      aliveProductIds: NO_PRODUCTS,
    });

    expect(outcome).toBe("keep");
  });

  const [first, second] = [{ name: "a.png" }, { name: "a.png" }];

  test("takes the success when the same images are still attached", () => {
    const outcome = judgeEarlierAdd({
      open: true,
      current: submitted,
      stored: storedSubmitted,
      submitted,
      currentImages: [first, second],
      submittedImages: [first, second],
      discardsImages: false,
      aliveProductIds: NO_PRODUCTS,
    });

    expect(outcome).toBe("adopt");
  });

  test.each([
    ["added", [first, second], [first]],
    ["removed", [first], [first, second]],
    ["replaced by one of the same name", [second], [first]],
    ["attached to an item added without images", [first], []],
  ])(
    "leaves the input and the draft alone when an image was %s since",
    (_case, currentImages, submittedImages) => {
      const outcome = judgeEarlierAdd({
        open: true,
        current: submitted,
        stored: storedSubmitted,
        submitted,
        currentImages,
        submittedImages,
        discardsImages: false,
        aliveProductIds: NO_PRODUCTS,
      });

      expect(outcome).toBe("keep");
    },
  );

  test.each([
    ["adopt", "no image is attached", submitted, []],
    ["keep", "an image was attached since", submitted, [second]],
    ["keep", "the text was edited since", edited, []],
  ] as const)(
    "answers %s in a dialog that discards images on closing when %s",
    (expected, _case, current, currentImages) => {
      const outcome = judgeEarlierAdd({
        open: true,
        current,
        stored: { kind: "none" },
        submitted,
        currentImages,
        submittedImages: [first],
        discardsImages: true,
        aliveProductIds: NO_PRODUCTS,
      });

      expect(outcome).toBe(expected);
    },
  );

  // 選んだプロダクトが消えていると、送るのは初期値で、開き直すと選択は「選んでいない」に戻る(settleProductOnOpen)。
  const submittedWithDeleted = { ...submitted, productId: "product-gone" };

  test("takes the success into a reopened dialog when the chosen product was deleted", () => {
    const outcome = judgeEarlierAdd({
      open: true,
      current: submitted,
      stored: { kind: "none" },
      submitted: submittedWithDeleted,
      ...NO_IMAGES,
      aliveProductIds: NO_PRODUCTS,
    });

    expect(outcome).toBe("adopt");
  });

  test("clears the draft when the chosen product was deleted", () => {
    const outcome = judgeEarlierAdd({
      open: false,
      current: submitted,
      stored: storedSubmitted,
      submitted: submittedWithDeleted,
      ...NO_IMAGES,
      aliveProductIds: NO_PRODUCTS,
    });

    expect(outcome).toBe("clearDraft");
  });
});
