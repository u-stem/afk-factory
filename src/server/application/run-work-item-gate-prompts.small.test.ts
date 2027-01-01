import { describe, expect, test } from "bun:test";

import {
  approvedNoteLines,
  approvedNoteParts,
  redoLines,
  redoNoteParts,
} from "@/server/application/run-work-item-gate-prompts";

const person = (note: string) => ({ note, entry: "screen" as const });
const delegated = (note: string) => ({ note, entry: "mcp" as const });

const AGENT = "利用者が判断を任せたエージェント";
const NOT_A_GAP = "確かめられない違いとして扱わないでください";

describe("redoNoteParts", () => {
  test("puts the only note in the fence of the current note", () => {
    expect(
      redoNoteParts([person("Keep the API.")]).map((part) => part.label),
    ).toEqual(["human-note"]);
  });

  test("puts the earlier notes in a fence of their own, oldest first", () => {
    expect(
      redoNoteParts([
        person("First."),
        { note: "Second.", entry: null },
        person("Third."),
      ]).map((part) => part.text),
    ).toEqual(["First.\n\n---\n\nSecond.", "Third."]);
  });

  test("keeps the fence of the current note, though there is no note", () => {
    expect(redoNoteParts([]).map((part) => part.text)).toEqual([""]);
  });

  test("puts the note of a delegated agent in a fence that says so", () => {
    expect(
      redoNoteParts([delegated("Smaller.")]).map((part) => part.label),
    ).toEqual(["delegated-note"]);
  });

  test("fences every earlier note apart once one of them is of an agent", () => {
    expect(
      redoNoteParts([
        person("First."),
        delegated("Second."),
        person("Third."),
      ]).map((part) => [part.label, part.text]),
    ).toEqual([
      ["human-note-earlier-1", "First."],
      ["delegated-note-earlier-2", "Second."],
      ["human-note", "Third."],
    ]);
  });
});

describe("redoLines", () => {
  const said = (...notes: Parameters<typeof redoLines>[2]) =>
    redoLines("設計", "前の設計。", notes, "x").join("\n");

  test("says that a person wrote the current note", () => {
    expect(said(person("x"))).toContain(
      "<human-note-x> の区切りの中は、人が書いた、今の頼みの注文です。",
    );
  });

  test("says that a delegated agent wrote the current note", () => {
    expect(said(delegated("x"))).toContain(
      `<delegated-note-x> の区切りの中は、${AGENT}が書いた、今の頼みの注文です。`,
    );
  });

  test("sends the reader to the line before each fence for the writer", () => {
    expect(said(delegated("a"), person("b"))).toContain(
      "書いた側は、区切りの前の行にあります。",
    );
  });

  test("says nothing of an agent when people wrote every note", () => {
    expect(said(person("a"), person("b"))).not.toContain(AGENT);
  });
});

describe("the fences that a line about the notes points to", () => {
  const notes = [person("a"), delegated("b")];

  test("names how the fences of the earlier notes begin", () => {
    expect(
      redoLines("設計", "前の設計。", [...notes, person("c")], "x").join("\n"),
    ).toContain(
      "名前が human-note-earlier- か delegated-note-earlier- で始まる区切りに、",
    );
  });

  test.each(["requirements", "design"] as const)(
    "names how the fences of the %s begin, apart from the other document",
    (document) => {
      expect(
        approvedNoteLines(document, "文書", notes, "x", true).join("\n"),
      ).toContain(
        `名前が ${document}-human-note- か ${document}-delegated-note- で始まる区切りに、`,
      );
    },
  );

  test.each(["requirements", "design"] as const)(
    "begins every fence of the %s with a name that the line gives",
    (document) => {
      expect(
        approvedNoteParts(document, notes).filter(
          ({ label }) =>
            !label.startsWith(`${document}-human-note-`) &&
            !label.startsWith(`${document}-delegated-note-`),
        ),
      ).toEqual([]);
    },
  );
});

describe("approvedNoteParts", () => {
  test("puts the notes of people in one fence", () => {
    expect(
      approvedNoteParts("design", [person("a"), person("b")]).map(
        (part) => part.label,
      ),
    ).toEqual(["design-human-notes"]);
  });

  test("fences every note apart once one of them is of an agent", () => {
    expect(
      approvedNoteParts("design", [person("a"), delegated("b")]).map(
        (part) => part.label,
      ),
    ).toEqual(["design-human-note-1", "design-delegated-note-2"]);
  });

  test("makes no fence without a note", () => {
    expect(approvedNoteParts("design", [])).toEqual([]);
  });
});

describe("approvedNoteLines", () => {
  const said = (...notes: Parameters<typeof approvedNoteLines>[2]) =>
    approvedNoteLines("design", "設計", notes, "x", true).join("\n");

  test("tells not to report what the note of a person changed", () => {
    expect(said(person("a"))).toContain(NOT_A_GAP);
  });

  test("does not tell so for the notes of a delegated agent", () => {
    expect(said(delegated("a"))).not.toContain(NOT_A_GAP);
  });

  test("tells so only for the notes of people when both wrote", () => {
    expect(said(person("a"), delegated("b"))).toContain(
      `人の注文（<design-human-note-1-x>）によるものなら、${NOT_A_GAP}。`,
    );
  });

  test("names the writer on the line before each fence", () => {
    expect(
      approvedNoteParts("design", [person("a"), delegated("b")]).map(
        (part) => part.note,
      ),
    ).toEqual(["人の注文(古い順の1件目)", `${AGENT}の注文(古い順の2件目)`]);
  });

  test("says nothing without a note", () => {
    expect(approvedNoteLines("design", "設計", [], "x", false)).toEqual([]);
  });
});
