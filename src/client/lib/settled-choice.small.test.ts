import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { createSettledChoice } from "@/client/lib/settled-choice";

describe("createSettledChoice", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("sends nothing before the delay passes", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    jest.advanceTimersByTime(499);

    expect(sent).toEqual([]);
  });

  test("sends the choice once the delay passes", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    jest.advanceTimersByTime(500);

    expect(sent).toEqual(["a"]);
  });

  test("sends only the last of three quick changes", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    jest.advanceTimersByTime(300);
    choice.choose("b");
    jest.advanceTimersByTime(300);
    choice.choose("c");
    jest.advanceTimersByTime(500);

    expect(sent).toEqual(["c"]);
  });

  test("sends the pending choice at once when flushed", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    choice.flush();

    expect(sent).toEqual(["a"]);
  });

  test("does not send the flushed choice again when the delay passes", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    choice.flush();
    jest.advanceTimersByTime(1000);

    expect(sent).toEqual(["a"]);
  });

  test("sends nothing when flushed with no pending choice", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.flush();

    expect(sent).toEqual([]);
  });

  test("sends a choice made after a send", () => {
    const sent: string[] = [];
    const choice = createSettledChoice<string>(500, (value) => {
      sent.push(value);
    });

    choice.choose("a");
    jest.advanceTimersByTime(500);
    choice.choose("b");
    jest.advanceTimersByTime(500);

    expect(sent).toEqual(["a", "b"]);
  });
});
