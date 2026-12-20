import { describe, expect, test } from "bun:test";

import {
  AUTO_RUN_OFF_TEXT,
  AUTO_RUN_TURNED_ON_TEXT,
  awayNoteOf,
  RETURN_FAILED_RELOAD_TEXT,
  RETURN_FAILED_TEXT,
  returnFailureOf,
} from "@/client/features/away/lib/away-note";

const STOPPED = {
  text: "claude のログインが切れています",
  tone: "action",
} as const;

const CALM = {
  returnFailed: null,
  stopped: null,
  autoRun: true,
  turnsOffAutoRun: false,
} as const;

describe("awayNoteOf", () => {
  test("says nothing when auto-run was on before and nothing is wrong", () => {
    expect(awayNoteOf(CALM)).toBeNull();
  });

  test("says that auto-run was turned on and will be turned off", () => {
    expect(awayNoteOf({ ...CALM, turnsOffAutoRun: true })).toEqual({
      text: AUTO_RUN_TURNED_ON_TEXT,
      tone: "notice",
    });
  });

  test("says that auto-run is off when a person turned it off during the away", () => {
    expect(awayNoteOf({ ...CALM, autoRun: false })).toEqual({
      text: AUTO_RUN_OFF_TEXT,
      tone: "action",
    });
  });

  test("says that auto-run is off even when the away had turned it on", () => {
    expect(
      awayNoteOf({ ...CALM, autoRun: false, turnsOffAutoRun: true })?.text,
    ).toBe(AUTO_RUN_OFF_TEXT);
  });

  test("puts the stop of the factory before the sentence of auto-run", () => {
    expect(
      awayNoteOf({ ...CALM, stopped: STOPPED, turnsOffAutoRun: true }),
    ).toEqual(STOPPED);
  });

  test("puts the stop of the factory before auto-run being off", () => {
    expect(awayNoteOf({ ...CALM, stopped: STOPPED, autoRun: false })).toEqual(
      STOPPED,
    );
  });

  test("puts the failure to return before everything", () => {
    expect(
      awayNoteOf({ ...CALM, returnFailed: "retry", stopped: STOPPED }),
    ).toEqual({ text: RETURN_FAILED_TEXT, tone: "action" });
  });

  test("asks to reload the screen when the server refused the request", () => {
    expect(awayNoteOf({ ...CALM, returnFailed: "reload" })).toEqual({
      text: RETURN_FAILED_RELOAD_TEXT,
      tone: "action",
    });
  });
});

describe("returnFailureOf", () => {
  test.each([
    ["the server refused the request", "rejected", "reload"],
    ["the server did not answer", "network", "retry"],
    ["the server failed", "server", "retry"],
  ] as const)("asks for %s", (_case, reason, expected) => {
    expect(returnFailureOf(reason)).toBe(expected);
  });
});
