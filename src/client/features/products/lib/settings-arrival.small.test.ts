import { describe, expect, test } from "bun:test";

import { createSettingsArrival } from "@/client/features/products/lib/settings-arrival";

const ID = "4f1c2a9e-0000-4000-8000-000000000001";
const OTHER_ID = "4f1c2a9e-0000-4000-8000-000000000002";

describe("createSettingsArrival", () => {
  test.each([
    ["name", "name"],
    ["repository", "repository"],
  ] as const)(
    "gives the marked field to the marked product (%s)",
    (_case, field) => {
      const arrival = createSettingsArrival();
      arrival.mark(ID, field);

      const found = arrival.fieldFor(ID);

      expect(found).toBe(field);
    },
  );

  test("gives no field to another product", () => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "name");

    const found = arrival.fieldFor(OTHER_ID);

    expect(found).toBeUndefined();
  });

  test("gives no field before anything is marked", () => {
    const arrival = createSettingsArrival();

    const found = arrival.fieldFor(ID);

    expect(found).toBeUndefined();
  });

  test("keeps only the latest mark", () => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "name");
    arrival.mark(OTHER_ID, "repository");

    const found = arrival.fieldFor(ID);

    expect(found).toBeUndefined();
  });

  test("forgets the mark of the given product", () => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "name");

    arrival.forget(ID);

    expect(arrival.fieldFor(ID)).toBeUndefined();
  });

  test("keeps the mark of another product", () => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "repository");

    arrival.forget(OTHER_ID);

    expect(arrival.fieldFor(ID)).toBe("repository");
  });

  test.each([
    ["the settings screen", `/products/${ID}/settings`],
    ["a trailing slash", `/products/${ID}/settings/`],
  ])("keeps the mark when the move landed (%s)", (_case, pathname) => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "name");

    arrival.forgetUnlessOn(ID, pathname);

    expect(arrival.fieldFor(ID)).toBe("name");
  });

  test.each([
    ["the product page", `/products/${ID}`],
    ["another product's settings", `/products/${OTHER_ID}/settings`],
    ["all work items", "/"],
  ])("forgets the mark when the move did not land (%s)", (_case, pathname) => {
    const arrival = createSettingsArrival();
    arrival.mark(ID, "name");

    arrival.forgetUnlessOn(ID, pathname);

    expect(arrival.fieldFor(ID)).toBeUndefined();
  });
});
