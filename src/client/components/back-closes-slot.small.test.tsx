import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  BackClosesProvider,
  BackClosesSlot,
} from "@/client/components/back-closes-slot";

const slot = <BackClosesSlot open onClose={() => undefined} />;

test("the slot does nothing when no part is handed over", () => {
  expect(renderToStaticMarkup(slot)).toBe("");
});

test("the slot places the part that is handed over", () => {
  const Part = ({ open }: { open: boolean }) => (
    <i>{open ? "open" : "closed"}</i>
  );

  expect(
    renderToStaticMarkup(
      <BackClosesProvider value={Part}>{slot}</BackClosesProvider>,
    ),
  ).toBe("<i>open</i>");
});
