import { describe, expect, test } from "bun:test";

import { toasterPlacement, toastPlaceOf } from "@/client/lib/toast-place";

const state = { buttonShown: true, panelOpen: false, roomBeside: true };

describe("toastPlaceOf", () => {
  test.each([
    ["no button", { ...state, buttonShown: false }, "default"],
    ["the button", state, "above-button"],
    ["the panel", { ...state, panelOpen: true }, "beside-panel"],
    [
      "the panel on a narrow screen",
      { ...state, panelOpen: true, roomBeside: false },
      "top",
    ],
  ] as const)("keeps clear of %s", (_case, input, place) => {
    expect(toastPlaceOf(input)).toBe(place);
  });
});

describe("toasterPlacement", () => {
  test("leaves the default of the toaster alone", () => {
    expect(toasterPlacement("default")).toEqual({});
  });

  test("lifts the toasts above the button", () => {
    expect(toasterPlacement("above-button")).toMatchObject({
      offset: { bottom: 84 },
      mobileOffset: { bottom: 76 },
    });
  });

  test("moves the toasts to the left of the panel", () => {
    expect(toasterPlacement("beside-panel")).toMatchObject({
      offset: { right: 440 },
    });
  });

  test("moves the toasts to the top", () => {
    expect(toasterPlacement("top")).toEqual({ position: "top-center" });
  });
});
