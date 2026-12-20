import { describe, expect, test } from "bun:test";

import {
  AWAY_OVERLAY_ATTRIBUTE,
  createChangedControlTracker,
  isSelecting,
  isTextEntry,
  overlayOpen,
  toggleControls,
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
    ["a hidden input", { tagName: "INPUT", type: "hidden" }, false],
    ["a file input", { tagName: "INPUT", type: "file" }, false],
    ["a color input", { tagName: "INPUT", type: "color" }, false],
    ["a range input", { tagName: "INPUT", type: "range" }, false],
    ["an image input", { tagName: "INPUT", type: "image" }, false],
    ["a reset input", { tagName: "INPUT", type: "reset" }, false],
    ["a button input", { tagName: "INPUT", type: "button" }, false],
    ["an input without a known type", { tagName: "INPUT" }, true],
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

  test("leaves out the veil of an away, which is not a busy screen", () => {
    const seen: string[] = [];
    overlayOpen({
      querySelector: (selectors) => {
        seen.push(selectors);
        return null;
      },
    });
    expect(seen.join()).toContain(
      `[role="alertdialog"]:not([${AWAY_OVERLAY_ATTRIBUTE}])`,
    );
  });
});

describe("isSelecting", () => {
  test.each([
    ["no selection", null, false],
    ["a collapsed caret", { isCollapsed: true, toString: () => "" }, false],
    ["a range of text", { isCollapsed: false, toString: () => "abc" }, true],
    ["a range with no text", { isCollapsed: false, toString: () => "" }, false],
  ])("decides for %s", (_case, selection, expected) => {
    expect(isSelecting(selection)).toBe(expected);
  });
});

function field(value: string, isConnected = true) {
  return { value, isConnected };
}

// 文書の代わり。ネイティブの部品(`checked`)と ARIA の部品(`aria-checked`)を、サイドバーの中か外かと一緒に持つ。
function toggle(
  state: boolean,
  options: { aria?: boolean; sidebar?: boolean } = {},
) {
  return {
    isConnected: true,
    checked: options.aria === true ? undefined : state,
    ariaChecked: String(state),
    sidebar: options.sidebar === true,
    getAttribute(name: string) {
      return name === "aria-checked" ? this.ariaChecked : null;
    },
    closest(selectors: string) {
      return this.sidebar && selectors === '[data-sidebar="sidebar"]'
        ? {}
        : null;
    },
  };
}

describe("toggleControls", () => {
  test("leaves out the controls in the sidebar", () => {
    const outside = toggle(true);
    const inside = toggle(true, { sidebar: true });
    expect(
      toggleControls({ querySelectorAll: () => [outside, inside] }),
    ).toEqual([outside]);
  });

  test("looks for checkboxes, radios and switches", () => {
    const seen: string[] = [];
    toggleControls({
      querySelectorAll: (selectors) => {
        seen.push(selectors);
        return [];
      },
    });
    expect(seen.join()).toMatch(
      /input\[type="checkbox"\].*input\[type="radio"\].*\[role="checkbox"\].*\[role="radio"\].*\[role="switch"\]/,
    );
  });
});

describe("createChangedControlTracker", () => {
  test("holds nothing before anyone types or toggles", () => {
    expect(createChangedControlTracker().hasUnsavedChanges()).toBe(false);
  });

  test("holds a field that was typed into and still has text", () => {
    const tracker = createChangedControlTracker();
    tracker.noteTyped(field("abc"));
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("lets go of a field that was emptied", () => {
    const tracker = createChangedControlTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.value = "";
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("lets go of a field that left the page", () => {
    const tracker = createChangedControlTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.isConnected = false;
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("keeps holding after another field is emptied", () => {
    const tracker = createChangedControlTracker();
    const kept = field("abc");
    const emptied = field("x");
    tracker.noteTyped(kept);
    tracker.noteTyped(emptied);
    emptied.value = "";
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("forgets a field it let go of", () => {
    const tracker = createChangedControlTracker();
    const typed = field("abc");
    tracker.noteTyped(typed);
    typed.value = "";
    tracker.hasUnsavedChanges();
    typed.value = "def";
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("drops a field that left the page when another one is noted", () => {
    const tracker = createChangedControlTracker();
    const gone = field("abc");
    const other = field("x");
    tracker.noteTyped(gone);
    gone.isConnected = false;
    tracker.noteTyped(other);
    // 外れたときに捨てた欄は、戻っても数えない。残っていれば、ここで true になる。
    gone.isConnected = true;
    other.value = "";
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("does not hold a toggle that was only registered", () => {
    const tracker = createChangedControlTracker();
    tracker.registerToggles([toggle(true)]);
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("holds a native toggle that differs from its first state", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true);
    tracker.registerToggles([box]);
    box.checked = false;
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("holds an ARIA toggle that differs from its first state", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true, { aria: true });
    tracker.registerToggles([box]);
    box.ariaChecked = "false";
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("holds a toggle that got its state after it was registered without one", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true, { aria: true });
    box.getAttribute = () => null;
    tracker.registerToggles([box]);
    box.getAttribute = () => "true";
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("lets go of a toggle that went back to its first state", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true);
    tracker.registerToggles([box]);
    box.checked = false;
    box.checked = true;
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("keeps the first state when a toggle is registered again", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true);
    tracker.registerToggles([box]);
    box.checked = false;
    tracker.registerToggles([box]);
    expect(tracker.hasUnsavedChanges()).toBe(true);
  });

  test("lets go of a toggle that left the page", () => {
    const tracker = createChangedControlTracker();
    const box = toggle(true);
    tracker.registerToggles([box]);
    box.checked = false;
    box.isConnected = false;
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });

  test("drops a toggle that left the page when another one is registered", () => {
    const tracker = createChangedControlTracker();
    const gone = toggle(true);
    tracker.registerToggles([gone]);
    gone.isConnected = false;
    tracker.registerToggles([toggle(true)]);
    gone.isConnected = true;
    gone.checked = false;
    expect(tracker.hasUnsavedChanges()).toBe(false);
  });
});
