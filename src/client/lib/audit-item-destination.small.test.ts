import { describe, expect, test } from "bun:test";

import {
  destinationChoice,
  destinationOptions,
  liveDestination,
  NO_DESTINATION,
  parseDestinationChoice,
} from "@/client/lib/audit-item-destination";

const PRODUCTS = [
  { id: "p1", name: "ブログ", repositories: ["acme/api", "acme/web"] },
  { id: "p2", name: "ドキュメント", repositories: [] },
  { id: "p3", name: "ツール", repositories: ["acme/tool"] },
];

describe("destinationOptions", () => {
  test("lists a pair of the product and the repository, in the order of the products", () => {
    expect(destinationOptions(PRODUCTS).map((option) => option.label)).toEqual([
      "ブログ / acme/api",
      "ブログ / acme/web",
      "ツール / acme/tool",
    ]);
  });

  test("gives each option a value that tells the product and the repository", () => {
    expect(destinationOptions(PRODUCTS)[1]?.value).toBe("p1 acme/web");
  });

  test("carries the destination that the setting takes", () => {
    expect(destinationOptions(PRODUCTS)[2]?.destination).toEqual({
      productId: "p3",
      repository: "acme/tool",
    });
  });

  test("lists nothing when no product has a repository", () => {
    expect(
      destinationOptions([
        { id: "p2", name: "ドキュメント", repositories: [] },
      ]),
    ).toEqual([]);
  });
});

describe("destinationChoice", () => {
  test("returns the value of the option for a destination that is live", () => {
    expect(
      destinationChoice({ productId: "p3", repository: "acme/tool" }, PRODUCTS),
    ).toBe("p3 acme/tool");
  });

  test("returns the value of none when no destination is set", () => {
    expect(destinationChoice(null, PRODUCTS)).toBe(NO_DESTINATION);
  });

  test("returns the value of none for a destination that is no longer live", () => {
    expect(
      destinationChoice({ productId: "gone", repository: "x/y" }, PRODUCTS),
    ).toBe(NO_DESTINATION);
  });
});

describe("parseDestinationChoice", () => {
  test("returns null for none", () => {
    expect(parseDestinationChoice(NO_DESTINATION, PRODUCTS)).toBeNull();
  });

  test("returns the destination of the option", () => {
    expect(parseDestinationChoice("p1 acme/api", PRODUCTS)).toEqual({
      productId: "p1",
      repository: "acme/api",
    });
  });

  test("returns undefined for a value that no option has", () => {
    expect(parseDestinationChoice("p1 acme/other", PRODUCTS)).toBeUndefined();
  });
});

describe("liveDestination", () => {
  test("returns the destination when the product and the repository are live", () => {
    expect(
      liveDestination({ productId: "p3", repository: "acme/tool" }, PRODUCTS),
    ).toEqual({ productId: "p3", repository: "acme/tool" });
  });

  test("returns nothing when no destination is set", () => {
    expect(liveDestination(null, PRODUCTS)).toBeUndefined();
  });

  test("returns nothing when the product is gone", () => {
    expect(
      liveDestination({ productId: "gone", repository: "acme/tool" }, PRODUCTS),
    ).toBeUndefined();
  });

  test("returns nothing when the repository is no longer one of the product", () => {
    expect(
      liveDestination({ productId: "p3", repository: "acme/api" }, PRODUCTS),
    ).toBeUndefined();
  });
});
