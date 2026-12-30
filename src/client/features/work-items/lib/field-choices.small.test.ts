import { describe, expect, test } from "bun:test";

import {
  type ChoiceField,
  fieldChoicesOf,
} from "@/client/features/work-items/lib/field-choices";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { plain } from "@/client/lib/text-parts";

const STORE = {
  id: "p1",
  name: "ストア",
  repositories: ["acme/web", "acme/api"],
};

function setup(changes: Partial<WorkItemInputs> = {}) {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...values: unknown[]) => {
      calls.push([name, ...values]);
    };
  const inputs: WorkItemInputs = {
    values: {
      title: "",
      kind: "feature",
      description: "",
      causedBy: null,
      pattern: null,
      factoryChooses: true,
      startAfter: "",
      recording: false,
    },
    errors: { fields: {}, form: undefined },
    elements: {
      title: null,
      kind: null,
      pattern: null,
      product: null,
      repository: null,
      causedBy: null,
      description: null,
      recording: null,
      docker: null,
      startAfter: null,
    },
    session: 0,
    products: [STORE],
    productId: "p1",
    repository: "acme/api",
    onProductChange: record("product"),
    onRepositoryChange: record("repository"),
    kindChoices: [
      { kind: "feature", disabled: false },
      { kind: "setup", disabled: true },
    ],
    kindNote: undefined,
    onTitleChange: record("title"),
    onKindChange: record("kind"),
    onPatternChange: record("pattern"),
    factoryChoice: {
      checked: true,
      onChange: record("factory"),
      pending: true,
    },
    onCausedByChange: record("cause"),
    onDescriptionChange: record("description"),
    showsRecording: true,
    onRecordingChange: record("recording"),
    dockerChoice: { checked: false, onChange: record("docker") },
    onStartAfterChange: record("startAfter"),
    ...changes,
  };
  return { inputs, calls };
}

// 欄の選択肢を選んだときに、呼ばれたもの。
function callsOf(field: ChoiceField, label: string): unknown[][] {
  const { inputs, calls } = setup();
  const { choices } = fieldChoicesOf(field, inputs);
  choices.find((choice) => choice.label === label)?.choose();
  return calls;
}

function checkedOf(field: ChoiceField, inputs: WorkItemInputs): string[] {
  return fieldChoicesOf(field, inputs)
    .choices.filter(({ checked }) => checked)
    .map(({ label }) => label);
}

describe("fieldChoicesOf", () => {
  test.each<[ChoiceField, string[]]>([
    ["productId", ["未定", "ストア"]],
    ["repository", ["未定", "acme/web", "acme/api"]],
    ["kind", ["機能", "初期設定"]],
    ["pattern", ["ファクトリーに任せる", "要件を決める", "設計を書く"]],
    ["recording", ["録画を残す"]],
    ["docker", ["Docker を使う"]],
  ])("lists what can be chosen for %s", (field, expected) => {
    expect(
      fieldChoicesOf(field, setup().inputs).choices.map(({ label }) => label),
    ).toEqual(expected);
  });

  test.each<[ChoiceField, string[]]>([
    ["productId", ["ストア"]],
    ["repository", ["acme/api"]],
    ["kind", ["機能"]],
    ["pattern", ["ファクトリーに任せる"]],
    ["recording", []],
    ["docker", []],
  ])("checks what is chosen for %s", (field, expected) => {
    expect(checkedOf(field, setup().inputs)).toEqual(expected);
  });

  test("checks undecided when no product is chosen", () => {
    expect(checkedOf("productId", setup({ productId: null }).inputs)).toEqual([
      "未定",
    ]);
  });

  test("takes several only for the flow, the recording and Docker", () => {
    const fields = [
      "productId",
      "repository",
      "kind",
      "pattern",
      "recording",
      "docker",
    ] as const;

    expect(
      fields.filter((field) => fieldChoicesOf(field, setup().inputs).multiple),
    ).toEqual(["pattern", "recording", "docker"]);
  });

  test.each<[ChoiceField, string, unknown[]]>([
    ["productId", "ストア", ["product", "p1"]],
    ["productId", "未定", ["product", null]],
    ["repository", "acme/web", ["repository", "acme/web"]],
    ["kind", "機能", ["kind", "feature"]],
    ["pattern", "ファクトリーに任せる", ["factory", false]],
    ["pattern", "要件を決める", ["pattern", "requirements_first"]],
    ["recording", "録画を残す", ["recording", true]],
    ["docker", "Docker を使う", ["docker", true]],
  ])("tells the choice for %s (%s)", (field, label, expected) => {
    expect(callsOf(field, label)).toEqual([expected]);
  });

  test("keeps a kind that cannot be chosen in the list, but disabled", () => {
    const { choices } = fieldChoicesOf("kind", setup().inputs);

    expect(choices.map(({ disabled }) => disabled)).toEqual([false, true]);
  });

  test("says why the kinds are limited", () => {
    const kindNote = [plain("理由")];

    expect(fieldChoicesOf("kind", setup({ kindNote }).inputs).note).toBe(
      kindNote,
    );
  });

  test("has nothing to choose for Docker in a form that does not offer it", () => {
    const { inputs } = setup({ dockerChoice: undefined });

    expect(fieldChoicesOf("docker", inputs).choices).toEqual([]);
  });

  test("has no kind to choose when the kind cannot be changed", () => {
    const { inputs } = setup({ kindChoices: null });

    expect(fieldChoicesOf("kind", inputs).choices).toEqual([]);
  });

  test.each(["productId", "repository"] as const)(
    "disables every choice of %s and says why while it cannot be changed",
    (field) => {
      const { inputs } = setup({ placementLockedNote: "変えられません" });
      const { choices, note } = fieldChoicesOf(field, inputs);

      expect([choices.every(({ disabled }) => disabled), note]).toEqual([
        true,
        [plain("変えられません")],
      ]);
    },
  );

  test("says that the factory chooses later while it has not chosen", () => {
    const [factory] = fieldChoicesOf("pattern", setup().inputs).choices;

    expect(factory?.note).toBe("着手の前に選びます");
  });

  test("says nothing of a choice that the factory already made", () => {
    const { inputs } = setup({
      factoryChoice: { checked: true, onChange: () => {}, pending: false },
    });

    expect(fieldChoicesOf("pattern", inputs).choices[0]?.note).toBeUndefined();
  });

  test("leaves out the factory where it does not choose", () => {
    const { inputs } = setup({ factoryChoice: undefined });

    expect(
      fieldChoicesOf("pattern", inputs).choices.map(({ label }) => label),
    ).toEqual(["要件を決める", "設計を書く"]);
  });

  test("tells no flow when the kind has none for the document", () => {
    const { inputs, calls } = setup();
    const { choices } = fieldChoicesOf("pattern", {
      ...inputs,
      values: { ...inputs.values, kind: "setup" },
    });

    choices.find(({ key }) => key === "design")?.choose();

    expect(calls).toEqual([]);
  });

  test("marks products with their name and kinds with their icon", () => {
    const { inputs } = setup();

    expect([
      fieldChoicesOf("productId", inputs).choices[1]?.mark,
      fieldChoicesOf("kind", inputs).choices[0]?.mark,
      fieldChoicesOf("repository", inputs).choices[1]?.mark,
    ]).toEqual([{ product: "ストア" }, { kind: "feature" }, undefined]);
  });
});
