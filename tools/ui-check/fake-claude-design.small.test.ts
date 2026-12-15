import { describe, expect, test } from "bun:test";

import { designPrompt } from "@/server/application/run-work-item-design-prompts";
import { DESIGN_FORMAT } from "@/server/infrastructure/design-format";

import {
  DESIGN_FIRST_TITLE,
  DESIGN_REDO_NOTE,
  designOutput,
  redoneDesignOutput,
} from "./design-fixtures";
import {
  isDesignPrompt,
  isDesignRedoPrompt,
  isDesignSchema,
  isReviewReportSchema,
  nextSession,
  workItemTitle,
} from "./fake-claude";

const PROMPT = designPrompt(
  { title: DESIGN_FIRST_TITLE, description: "期間を選ぶ。" },
  () => "n1",
);

describe("isDesignPrompt", () => {
  test("takes the prompt that the server sends to ask for a design", () => {
    expect(isDesignPrompt(PROMPT)).toBe(true);
  });

  test("leaves the prompt of an implementation", () => {
    expect(
      isDesignPrompt(
        "次の作業項目を実装し、作業ブランチにコミットまで行ってください。",
      ),
    ).toBe(false);
  });
});

describe("isDesignSchema", () => {
  test("takes the schema of the design that the server sends", () => {
    expect(isDesignSchema(DESIGN_FORMAT.jsonSchema)).toBe(true);
  });

  test("leaves the schema of a report that has a summary and findings", () => {
    expect(
      isDesignSchema(
        JSON.stringify({ properties: { summary: {}, findings: {} } }),
      ),
    ).toBe(false);
  });

  test("is not taken for the schema of a review", () => {
    expect(isReviewReportSchema(DESIGN_FORMAT.jsonSchema)).toBe(false);
  });
});

describe("designOutput", () => {
  test("is a design that the server reads, with files and a point that is not decided", () => {
    const design = DESIGN_FORMAT.parse(designOutput());

    expect([design?.files.length, design?.openQuestions.length]).toEqual([
      4, 1,
    ]);
  });
});

describe("nextSession for a design", () => {
  test("remembers that the first prompt asks for a design", () => {
    expect(
      nextSession(undefined, { resume: null, jsonSchema: null, prompt: PROMPT })
        .design,
    ).toBe(true);
  });

  test("keeps that the session is a design", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t", design: true },
        { resume: "s", jsonSchema: "{}", prompt: "Answer." },
      ).design,
    ).toBe(true);
  });

  test("does not mark an implementation as a design", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt:
          "次の作業項目を実装し、作業ブランチにコミットまで行ってください。",
      }).design,
    ).toBeUndefined();
  });

  test("reads the title of the item from the prompt of the design", () => {
    expect(workItemTitle(PROMPT)).toBe(DESIGN_FIRST_TITLE);
  });
});

describe("isDesignRedoPrompt", () => {
  const REDO_PROMPT = designPrompt(
    { title: DESIGN_FIRST_TITLE, description: "期間を選ぶ。" },
    () => "n1",
    { previous: designOutput(), notes: [DESIGN_REDO_NOTE] },
  );

  test("takes the prompt that the server sends to redo a design", () => {
    expect(isDesignRedoPrompt(REDO_PROMPT)).toBe(true);
  });

  test("leaves the prompt of a first design", () => {
    expect(isDesignRedoPrompt(PROMPT)).toBe(false);
  });

  test("is a prompt of a design too", () => {
    expect(isDesignPrompt(REDO_PROMPT)).toBe(true);
  });

  test("is remembered by the session", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt: REDO_PROMPT,
      }).designRedo,
    ).toBe(true);
  });

  test("is not remembered for a first design", () => {
    expect(
      nextSession(undefined, {
        resume: null,
        jsonSchema: null,
        prompt: PROMPT,
      }).designRedo,
    ).toBeUndefined();
  });

  test("is kept by the session for the answer", () => {
    expect(
      nextSession(
        { costUsd: 0.42, title: "t", design: true, designRedo: true },
        { resume: "s", jsonSchema: "{}", prompt: "Answer." },
      ).designRedo,
    ).toBe(true);
  });
});

describe("redoneDesignOutput", () => {
  test("is a design that the server reads, without a point that is not decided", () => {
    const design = DESIGN_FORMAT.parse(redoneDesignOutput());

    expect([design?.files.length, design?.openQuestions.length]).toEqual([
      2, 0,
    ]);
  });
});
