import { describe, expect, test } from "bun:test";

import {
  createTypedFieldTracker,
  isTextEntry,
  overlayOpen,
} from "@/client/lib/screen-busy";

describe("isTextEntry", () => {
  test.each([
    ["no element", null, false],
    ["a text input", { tagName: "INPUT", type: "text" }, true],
    ["a number input", { tagName: "INPUT", type: "number" }, true],
    ["a search input", { tagName: "INPUT", type: "search" }, true],
    ["a textarea", { tagName: "TEXTAREA" }, true],
    [
      "a content editable element",
      { tagName: "DIV", isContentEditable: true },
      true,
    ],
    ["a checkbox", { tagName: "INPUT", type: "checkbox" }, false],
    ["a radio button", { tagName: "INPUT", type: "radio" }, false],
    ["a submit input", { tagName: "INPUT", type: "submit" }, false],
    ["a button", { tagName: "BUTTON" }, false],
    ["a link", { tagName: "A" }, false],
    ["a plain div", { tagName: "DIV", isContentEditable: false }, false],
  ])("decides for %s", (_case, element, expected) => {
    expect(isTextEntry(element)).toBe(expected);
  });
});

describe("overlayOpen", () => {
  test("is true when the selector finds an element", () => {
    expect(overlayOpen({ querySelector: () => ({}) })).toBe(true);
  });

  test("is false when the selector finds nothing", () => {
    expect(overlayOpen({ querySelector: () => null })).toBe(false);
  });

  test("looks for dialogs, sheets, menus and lists of options", () => {
    const seen: string[] = [];
    overlayOpen({
      querySelector: (selectors) => {
        seen.push(selectors);
        return null;
      },
    });
    expect(seen.join()).toMatch(
      /\[role="dialog"\].*\[role="alertdialog"\].*\[role="menu"\].*\[role="listbox"\]/,
    );
  });
});

function field(value: string, isConnected = true) {
  return { value, isConnected };
}

describe("createTypedFieldTracker", () => {
  test("holds nothing before anyone types", () => {
    expect(createTypedFieldTracker().hasUnsavedText()).toBe(false);
  });

  test("holds a field that was typed into and still has text", () => {
    const tracker = createTypedFieldTracker();
    tracker.noteTyped(field("abc"));
    expect(tracker.hasUnsavedText()).toBe(true);
  });

  test("lets go of a field that was emptied", () => {
    const tracker = createTypedFieldTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.value = "";
    expect(tracker.hasUnsavedText()).toBe(false);
  });

  test("lets go of a field that left the page", () => {
    const tracker = createTypedFieldTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.isConnected = false;
    expect(tracker.hasUnsavedText()).toBe(false);
  });

  test("keeps holding after another field is emptied", () => {
    const tracker = createTypedFieldTracker();
    const kept = field("abc");
    const emptied = field("x");
    tracker.noteTyped(kept);
    tracker.noteTyped(emptied);
    emptied.value = "";
    expect(tracker.hasUnsavedText()).toBe(true);
  });

  test("forgets a field it let go of", () => {
    const tracker = createTypedFieldTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.value = "";
    tracker.hasUnsavedText();
    typed.value = "def";
    expect(tracker.hasUnsavedText()).toBe(false);
  });
});
