import { expect, test } from "bun:test";

import { noteOwnScroll, restsWhereItWasPut } from "@/client/lib/own-scroll";

test.each([
  ["the place itself", 400, true],
  ["a rounded place", 400.5, true],
  ["a place that a person moved to", 402, false],
])("after the page moved by itself, %s", (_name, y, expected) => {
  noteOwnScroll(400);

  expect(restsWhereItWasPut(y)).toBe(expected);
});
