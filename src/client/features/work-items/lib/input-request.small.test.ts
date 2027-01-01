import { describe, expect, test } from "bun:test";

import {
  answeredText,
  COMPLETE_NO_CHANGE_RELOAD_FAILURE_ERRORS,
  completeNoChangeFailureOf,
  CONTINUATION_MARK,
  CONTINUE_RELOAD_FAILURE_ERRORS,
  continueFailureOf,
  initialInputNote,
  inputNoteDraftKey,
  isBlankNote,
  isInputNoteDraftStale,
  noteWithAnswers,
  parseInputNoteDraft,
  questionsOfStop,
  serializeInputNoteDraft,
  shownInputRequest,
  startingInputNote,
  withoutDefaults,
} from "@/client/features/work-items/lib/input-request";
import { startingChoice } from "@/client/features/work-items/lib/question-answers";

describe("inputNoteDraftKey", () => {
  test("is kept per work item, so that a deleted item can take its draft along", () => {
    expect(inputNoteDraftKey("item-1")).toBe(
      "work-item-input-note-draft:item-1",
    );
  });
});

describe("serializeInputNoteDraft", () => {
  test("keeps the note with the stop it was written for", () => {
    expect(
      JSON.parse(
        serializeInputNoteDraft("stop-1", "Keep the coupons", null) ?? "",
      ),
    ).toEqual({ stopId: "stop-1", note: "Keep the coupons" });
  });

  test("saves nothing for a blank note when the server holds none", () => {
    expect(serializeInputNoteDraft("stop-1", " \n ", null)).toBeNull();
  });

  test("keeps an emptied field as empty when the server holds a note", () => {
    expect(
      JSON.parse(serializeInputNoteDraft("stop-1", " \n ", "Kept") ?? ""),
    ).toEqual({ stopId: "stop-1", note: "" });
  });
});

describe("parseInputNoteDraft", () => {
  const saved = JSON.stringify({ stopId: "stop-1", note: "Keep the coupons" });

  test("reads the note written for the same stop", () => {
    expect(parseInputNoteDraft("stop-1")(saved)).toBe("Keep the coupons");
  });

  test("leaves out the note written for another stop", () => {
    expect(parseInputNoteDraft("stop-2")(saved)).toBeUndefined();
  });

  test.each([
    ["nothing saved", null],
    ["text that is not JSON", "not json"],
    ["a value of another shape", JSON.stringify({ note: "x" })],
  ])("reads nothing from %s", (_case, value) => {
    expect(parseInputNoteDraft("stop-1")(value)).toBeUndefined();
  });

  test("reads an emptied field as an empty note, not as no draft", () => {
    expect(
      parseInputNoteDraft("stop-1")(
        JSON.stringify({ stopId: "stop-1", note: "" }),
      ),
    ).toBe("");
  });
});

describe("isInputNoteDraftStale", () => {
  const saved = JSON.stringify({ stopId: "stop-1", note: "Keep the coupons" });

  test("is false while the stop that the draft was written for waits", () => {
    expect(isInputNoteDraftStale(saved, "stop-1")).toBe(false);
  });

  test.each([
    ["another stop waits", "stop-2"],
    ["no stop waits", null],
  ])("is true when %s", (_case, stopId) => {
    expect(isInputNoteDraftStale(saved, stopId)).toBe(true);
  });

  test("is true for a draft that cannot be read", () => {
    expect(isInputNoteDraftStale("not json", "stop-1")).toBe(true);
  });

  test("is false when nothing is saved", () => {
    expect(isInputNoteDraftStale(null, null)).toBe(false);
  });
});

describe("initialInputNote", () => {
  test.each([
    ["the draft first", "draft", "kept", "draft"],
    ["the note the server kept next", undefined, "kept", "kept"],
    ["nothing last", undefined, null, ""],
  ])("starts with %s", (_case, draft, server, expected) => {
    expect(initialInputNote(draft, server)).toBe(expected);
  });
});

describe("isBlankNote", () => {
  test.each([
    ["", true],
    [" \n\t", true],
    ["a", false],
  ])("tells whether %p is blank", (note, expected) => {
    expect(isBlankNote(note)).toBe(expected);
  });
});

describe("questionsOfStop", () => {
  const QUESTION = { text: "A?", options: [], recommended: null, reason: "" };
  const brief = { questions: [QUESTION] };

  test.each([
    ["the questions of the brief", { note: null, brief }, [QUESTION]],
    ["nothing before the brief", { note: null, brief: null }, []],
    ["nothing when an earlier note has the answers", { note: "x", brief }, []],
  ])("gives %s", (_name, stop, expected) => {
    expect(questionsOfStop(stop)).toEqual(expected);
  });
});

describe("withoutDefaults", () => {
  test("leaves no option to start with", () => {
    const question = {
      text: "A?",
      options: ["Yes", "No"],
      recommended: 1,
      reason: "",
    };

    expect(withoutDefaults([question]).map(startingChoice)).toEqual([
      { choice: null, own: "" },
    ]);
  });
});

describe("noteWithAnswers", () => {
  const QUESTIONS = [
    { text: "Which?", options: ["A", "B"], recommended: 1, reason: "" },
    { text: "Who?", options: [], recommended: null, reason: "" },
  ];
  const CHOICES = [
    { choice: 1, own: "" },
    { choice: "own", own: "Us" },
  ] as const;

  const NOTHING = { choice: "own", own: "" } as const;
  const ANSWERS = "「Which?」には「B」\n「Who?」には「Us」";

  test.each([
    ["the answers, then the note", CHOICES, " Go. ", `${ANSWERS}\n\nGo.`],
    ["the answers alone without a note", CHOICES, " \n", ANSWERS],
    ["the note alone without an answer", [NOTHING, NOTHING], "Go.", "Go."],
    ["nothing without both", [NOTHING, NOTHING], "", ""],
  ])("has %s", (_name, choices, note, expected) => {
    expect(noteWithAnswers(QUESTIONS, choices, note)).toBe(expected);
  });
});

describe("answeredText", () => {
  test("says the note was received", () => {
    expect(answeredText("Keep the coupons")).toBe("補足を受け取りました。");
  });

  test.each([[null], [""], ["  "]])(
    "says the work goes on without a note (%p)",
    (note) => {
      expect(answeredText(note)).toBe("補足なしで続けます。");
    },
  );
});

describe("shownInputRequest", () => {
  const stop = { id: "stop-1" };

  test("gives the stop of an awaiting-input item", () => {
    expect(shownInputRequest("awaiting_input", stop)).toBe(stop);
  });

  test("gives nothing when the item has no open stop", () => {
    expect(shownInputRequest("awaiting_input", null)).toBeNull();
  });

  test.each(["todo", "running", "in_review", "done"] as const)(
    "gives nothing while the item is %s",
    (status) => {
      expect(shownInputRequest(status, stop)).toBeNull();
    },
  );
});

describe("CONTINUATION_MARK", () => {
  test("names a run that went on after input", () => {
    expect(CONTINUATION_MARK).toBe("入力を受けて続行");
  });
});

describe("CONTINUE_RELOAD_FAILURE_ERRORS", () => {
  test("says that the answer went through, so that the person does not press again", () => {
    expect(CONTINUE_RELOAD_FAILURE_ERRORS).toEqual({
      fields: {},
      form: "続ける操作は受け付けました。画面を読み直せなかったのでページを開き直してください。",
    });
  });
});

describe("continueFailureOf", () => {
  test("puts a note the server refused under the field", () => {
    expect(
      continueFailureOf({
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "too_long", max: 10_000 }],
      }),
    ).toEqual({
      errors: {
        fields: { note: "10000文字以内で入力してください。" },
        form: undefined,
      },
      notice: undefined,
      reload: false,
    });
  });

  test.each([
    ["not_continuable", "このタスクは、今は続けられません。"],
    [
      "input_request_changed",
      "入力待ちの中身が変わりました。もう一度確認してください。",
    ],
    [
      "worktree_missing",
      "作業のフォルダが見つからないため、続けられません。やり直してください。",
    ],
  ] as const)(
    "reads again and tells the item changed (%s)",
    (conflict, text) => {
      expect(
        continueFailureOf({ ok: false, reason: "conflict", conflict }),
      ).toEqual({
        errors: { fields: {}, form: undefined },
        notice: text,
        reload: true,
      });
    },
  );

  test("reads again and says the item cannot be continued when it is gone", () => {
    expect(continueFailureOf({ ok: false, reason: "not_found" })).toEqual({
      errors: { fields: {}, form: undefined },
      notice: "このタスクは、今は続けられません。",
      reload: true,
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度試してください。"],
    ["server", "サーバーでエラーが起きました。もう一度試してください。"],
  ] as const)(
    "puts a failure of the connection near the button (%s)",
    (reason, text) => {
      expect(continueFailureOf({ ok: false, reason })).toEqual({
        errors: { fields: {}, form: text },
        notice: undefined,
        reload: false,
      });
    },
  );
});

describe("startingInputNote", () => {
  const STOP = { id: "stop-1", note: "Kept by the server" };
  const draft = (stopId: string, note: string) =>
    JSON.stringify({ stopId, note });
  const reading = (saved: string | null) => () => saved;

  test("starts with the draft written for the stop", () => {
    expect(
      startingInputNote("item-1", STOP, reading(draft("stop-1", "My draft"))),
    ).toBe("My draft");
  });

  test("starts with the note of the server when the draft is for another stop", () => {
    expect(
      startingInputNote("item-1", STOP, reading(draft("stop-0", "Old stop"))),
    ).toBe("Kept by the server");
  });

  test("starts with the note of the server when nothing is saved", () => {
    expect(startingInputNote("item-1", STOP, reading(null))).toBe(
      "Kept by the server",
    );
  });

  test("starts empty when the person emptied the note the server holds", () => {
    expect(
      startingInputNote("item-1", STOP, reading(draft("stop-1", ""))),
    ).toBe("");
  });

  test("starts empty without a draft and without a note of the server", () => {
    expect(
      startingInputNote("item-1", { id: "stop-1", note: null }, reading(null)),
    ).toBe("");
  });

  test("starts as if nothing was saved when the storage cannot be read", () => {
    expect(
      startingInputNote("item-1", STOP, () => {
        throw new Error("denied");
      }),
    ).toBe("Kept by the server");
  });

  test("reads the draft of the item", () => {
    const keys: string[] = [];

    startingInputNote("item-7", STOP, (key) => {
      keys.push(key);
      return null;
    });

    expect(keys).toEqual([inputNoteDraftKey("item-7")]);
  });
});

describe("completeNoChangeFailureOf", () => {
  test.each([
    ["not_completable", "このタスクは、今は変更不要で完了にできません。"],
    [
      "input_request_changed",
      "入力待ちの中身が変わりました。もう一度確認してください。",
    ],
    [
      "work_changed",
      "作業のフォルダにエージェントの変更が残っています。変更を破棄するときは「中止」を選んでください。",
    ],
  ] as const)(
    "reads again and tells why the item cannot be completed (%s)",
    (conflict, text) => {
      expect(
        completeNoChangeFailureOf({ ok: false, reason: "conflict", conflict }),
      ).toEqual({
        errors: { fields: {}, form: undefined },
        notice: text,
        reload: true,
      });
    },
  );

  test("reads again and tells that the item cannot be completed when it is gone", () => {
    expect(
      completeNoChangeFailureOf({ ok: false, reason: "not_found" }),
    ).toEqual({
      errors: { fields: {}, form: undefined },
      notice: "このタスクは、今は変更不要で完了にできません。",
      reload: true,
    });
  });

  test.each(["network", "server"] as const)(
    "puts a failure of the connection near the button (%s)",
    (reason) => {
      const failure = completeNoChangeFailureOf({ ok: false, reason });

      expect([failure.notice, failure.reload, failure.errors.form]).toEqual([
        undefined,
        false,
        expect.any(String),
      ]);
    },
  );
});

describe("COMPLETE_NO_CHANGE_RELOAD_FAILURE_ERRORS", () => {
  test("does not ask to try again, because a second request cannot go through", () => {
    expect(COMPLETE_NO_CHANGE_RELOAD_FAILURE_ERRORS.form).not.toContain(
      "もう一度",
    );
  });
});
