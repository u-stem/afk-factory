import { describe, expect, test } from "bun:test";

import {
  CLOSE_REASON_CHOICES,
  editDescription,
  fieldErrorsFailure,
  parseCloseReason,
  parseKind,
} from "@/cli/commands/shared";
import type { EditOutcome } from "@/cli/editor";
import { CliError } from "@/cli/errors";
import { fakeContext } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import type { CloseReason, WorkItemKind } from "@/shared/api-types";

describe("fieldErrorsFailure", () => {
  test("names each field in the words of the screen", () => {
    const failure = fieldErrorsFailure(
      toSafe([
        { field: "description", code: "too_long", max: 10000 },
        { field: "extra", code: "invalid_type" },
      ]),
    );

    expect(failure.hint).toBe(
      "説明: 10000文字以内で入力してください。\nextra: 入力の形式が正しくありません。",
    );
  });
});

describe("parseKind", () => {
  test.each<[string, WorkItemKind]>([
    ["feature", "feature"],
    ["BUG", "bug"],
    ["機能", "feature"],
    [" 改善 ", "chore"],
  ])("reads %s", (text, kind) => {
    expect(parseKind(text)).toBe(kind);
  });

  test("rejects an unknown kind with the list of kinds", () => {
    expect(() => parseKind("epic")).toThrow(CliError);
  });
});

describe("parseCloseReason", () => {
  test.each<[string, CloseReason]>([
    ["intent", "intent"],
    ["TOO_BIG", "too_big"],
    ["不具合", "defect"],
    [" その他 ", "other"],
  ])("reads %s", (text, reason) => {
    expect(parseCloseReason(text)).toBe(reason);
  });

  test("rejects an unknown reason and lists the reasons in the words of the screen", () => {
    const error = (() => {
      try {
        return parseCloseReason("boring");
      } catch (caught) {
        return caught;
      }
    })();

    expect(error instanceof CliError ? error.hint : undefined).toBe(
      "次のどれかにしてください: intent（意図違い）、approach（方針違い）、defect（不具合）、too_big（大きすぎる）、other（その他）",
    );
  });
});

describe("CLOSE_REASON_CHOICES", () => {
  test("offers the reasons in the order of the screen with its names", () => {
    expect(
      CLOSE_REASON_CHOICES.map((choice) => `${choice.value} ${choice.note}`),
    ).toEqual([
      "intent 意図違い",
      "approach 方針違い",
      "defect 不具合",
      "too_big 大きすぎる",
      "other その他",
    ]);
  });
});

describe("editDescription", () => {
  // 端末で、エディタが決めた結果を返す文脈で、失敗を取り出す。
  async function failureOf(outcome: EditOutcome): Promise<CliError> {
    const { context } = fakeContext(
      {},
      {
        io: {
          ...fakeContext().context.io,
          inIsTty: true,
          outIsTty: true,
          edit: async () => outcome,
        },
      },
    );
    const error = await editDescription(context, "").catch(
      (caught: unknown) => caught,
    );
    if (error instanceof CliError) return error;
    throw new Error("expected a CliError");
  }

  test.each<[string, EditOutcome, string, string]>([
    [
      "text that is too large",
      { kind: "too_large", path: "/tmp/a b/description.md" },
      "説明が大きすぎます（エディタ）。512 KiB までです。",
      "書いた説明は、ファイルに残しました。短くしてから、--edit の代わりに --description-file '/tmp/a b/description.md' を付けてください。",
    ],
    [
      "a command that cannot be read",
      { kind: "invalid_command", variable: "VISUAL" },
      "VISUAL の書き方を読めません。引用符が閉じていません。",
      'VISUAL にはエディタのコマンドを書いてください（例: VISUAL="code --wait"）。',
    ],
    [
      "an editor that does not exist",
      { kind: "not_found", command: "nano\u001b[2J" },
      "エディタ nano[2J を起動できません。",
      'VISUAL か EDITOR にエディタのコマンドを書いてください（例: EDITOR="code --wait"）。どちらもなければ vi を使います。',
    ],
    [
      "an editor that failed",
      { kind: "failed", command: "vi", exitCode: 2 },
      "エディタ vi が終了コード 2 で終わりました。",
      "何も送っていません。",
    ],
    [
      "an editor that returned at once",
      { kind: "returned_early", command: "code" },
      "エディタ code が開いてすぐに戻りました。何も送っていません。",
      'ウィンドウを閉じるまで戻らない形で起動してください（例: EDITOR="code --wait"）。',
    ],
    [
      "a file that cannot be read",
      { kind: "unreadable" },
      "エディタで書いたファイルを読めませんでした。",
      "エディタがファイルを消したか、移したかもしれません。何も送っていません。",
    ],
  ])("tells %s", async (_case, outcome, message, hint) => {
    const error = await failureOf(outcome);

    expect([error.message, error.hint]).toEqual([message, hint]);
  });
});

describe("editDescription for a description that was written", () => {
  async function edited(initial: string, saved: string) {
    const { context } = fakeContext(
      {},
      {
        io: {
          ...fakeContext().context.io,
          inIsTty: true,
          outIsTty: true,
          edit: async () => ({ kind: "ok", text: saved }),
        },
      },
    );
    return editDescription(context, initial);
  }

  test("takes off the whitespace at the end of what was written", async () => {
    expect((await edited("", "書いた\n\n  ")).text).toBe("書いた");
  });

  test.each([
    ["the same text", "a", "a"],
    ["an LF that the editor added", "a", "a\n"],
    ["a CRLF that the editor added", "a", "a\r\n"],
    ["the same text that ends in a newline", "a\n", "a\n"],
    ["nothing written to an empty text", "", ""],
    ["a newline written to an empty text", "", "\n"],
  ])("takes %s as unchanged", async (_case, initial, saved) => {
    expect((await edited(initial, saved)).unchanged).toBe(true);
  });

  test.each([
    ["another text", "a", "b"],
    ["two newlines added", "a", "a\n\n"],
    ["the newline taken off", "a\n", "a"],
    ["the line ends turned into LF", "a\r\nb", "a\nb\n"],
    ["a space added", "a", "a "],
  ])("takes %s as changed", async (_case, initial, saved) => {
    expect((await edited(initial, saved)).unchanged).toBe(false);
  });
});
