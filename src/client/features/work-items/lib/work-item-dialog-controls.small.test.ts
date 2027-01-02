import { describe, expect, mock, test } from "bun:test";

import {
  type AddFormValues,
  createEmptyForm,
} from "@/client/features/work-items/lib/add-form";
import { UNCONFIRMED_ADD_TEXT } from "@/client/features/work-items/lib/sending-draft";
import {
  addControls,
  addInputs,
} from "@/client/features/work-items/lib/work-item-dialog-controls";
import { descriptionTemplate } from "@/shared/description-template";

const nothing = () => undefined;

function formOf(
  values: Partial<AddFormValues>,
  changes: Partial<Parameters<typeof addInputs>[0]> = {},
): Parameters<typeof addInputs>[0] {
  return {
    values: { ...createEmptyForm(), ...values },
    productId: null,
    repository: null,
    errors: { fields: {}, form: undefined },
    blank: false,
    notice: undefined,
    unconfirmed: false,
    failures: 0,
    session: 1,
    emptied: 0,
    saving: false,
    pending: false,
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
    setTitle: nothing,
    setKind: nothing,
    kindChoices: [],
    kindNote: undefined,
    setDescription: nothing,
    setProduct: nothing,
    setRepository: nothing,
    setCausedBy: nothing,
    setPattern: nothing,
    setFactoryChooses: nothing,
    showsFactoryChoice: true,
    showsRecording: false,
    setRecording: nothing,
    setDocker: nothing,
    setStartAfter: nothing,
    focusTitle: nothing,
    save: async () => undefined,
    discard: nothing,
    discardInPlace: nothing,
    resetAfterClose: nothing,
    ...changes,
  };
}

describe("addControls", () => {
  test("offers the headings until the description has one", () => {
    const setDescription = mock(nothing);
    const form = formOf({ description: "本文" }, { setDescription });

    addControls(form, undefined, nothing).insertHeadings?.();

    expect(setDescription).toHaveBeenCalledTimes(1);
    const template = descriptionTemplate("feature");
    expect(
      addControls(formOf({ description: template }), undefined, nothing)
        .insertHeadings,
    ).toBeUndefined();
  });

  test.each([
    ["nothing", undefined, false, undefined],
    ["the unknown result", undefined, true, UNCONFIRMED_ADD_TEXT],
    ["the failure rather than the unknown result", "失敗", true, "失敗"],
  ])("shows %s in the footer", (_case, formError, unconfirmed, shown) => {
    const form = formOf(
      {},
      { errors: { fields: {}, form: formError }, unconfirmed },
    );

    expect(addControls(form, undefined, nothing).formError).toBe(shown);
  });

  test("shows the discard button only when something is written", () => {
    const visible = (blank: boolean) =>
      addControls(formOf({}, { blank }), undefined, nothing).discard.visible;

    expect([visible(true), visible(false)]).toEqual([false, true]);
  });
});

describe("addInputs", () => {
  test("offers the choice of the factory only for the kinds that have one", () => {
    const choice = (showsFactoryChoice: boolean) =>
      addInputs(formOf({}, { showsFactoryChoice }), []).factoryChoice?.checked;

    expect([choice(true), choice(false)]).toEqual([true, undefined]);
  });

  test("offers Docker only for the setup", () => {
    const choice = (kind: AddFormValues["kind"]) =>
      addInputs(formOf({ kind, docker: true }), []).dockerChoice?.checked;

    expect([choice("setup"), choice("feature")]).toEqual([true, undefined]);
  });
});
