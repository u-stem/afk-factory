import { describe, expect, test } from "bun:test";

import {
  DOC_IMAGES,
  type DocImage,
  docImageScenarios,
  selectorsFor,
  sourceNameOf,
} from "./docs-images";
import { scenarioName } from "./scenarios";

const WHOLE: DocImage = {
  name: "whole",
  path: "/settings",
  theme: "light",
  accent: "blue",
  width: 1280,
};

const PART: DocImage = { ...WHOLE, name: "part", cropTo: ".part" };

const OTHER_PART: DocImage = { ...WHOLE, name: "other", cropTo: ".other" };

describe("DOC_IMAGES", () => {
  test("names every image once", () => {
    const names = DOC_IMAGES.map((image) => image.name);

    expect(new Set(names).size).toBe(names.length);
  });

  test.each(DOC_IMAGES.map((image) => [image.name]))(
    "names %s with lowercase words joined by hyphens",
    (name) => {
      expect(name).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    },
  );
});

describe("docImageScenarios", () => {
  test("shoots after the samples are seeded", () => {
    const data = docImageScenarios().map((scenario) => scenario.data);

    expect(new Set(data)).toEqual(new Set(["seeded"]));
  });

  test("shoots a screen once even when two images use it", () => {
    expect(docImageScenarios([WHOLE, PART])).toHaveLength(1);
  });

  test("keeps the order in which the images first need a screen", () => {
    const other: DocImage = { ...WHOLE, name: "dark", theme: "dark" };

    expect(docImageScenarios([WHOLE, other, PART]).map(scenarioName)).toEqual([
      "settings-light-blue-1280",
      "settings-dark-blue-1280",
    ]);
  });
});

describe("selectorsFor", () => {
  test("returns the crop selectors of the images shot on that screen", () => {
    const [scenario] = docImageScenarios([WHOLE]);
    if (scenario === undefined) throw new Error("Expected a scenario");

    expect(selectorsFor(scenario, [WHOLE, PART, OTHER_PART])).toEqual([
      ".part",
      ".other",
    ]);
  });

  test("returns a selector once when two images share it", () => {
    const [scenario] = docImageScenarios([WHOLE]);
    if (scenario === undefined) throw new Error("Expected a scenario");

    expect(selectorsFor(scenario, [PART, { ...PART, name: "again" }])).toEqual([
      ".part",
    ]);
  });

  test("returns nothing for a screen no cropped image uses", () => {
    const [scenario] = docImageScenarios([WHOLE]);
    if (scenario === undefined) throw new Error("Expected a scenario");

    expect(selectorsFor(scenario, [{ ...PART, theme: "dark" }])).toEqual([]);
  });
});

describe("sourceNameOf", () => {
  test("names the shot the image is made from", () => {
    expect(sourceNameOf(PART)).toBe("settings-light-blue-1280");
  });
});
