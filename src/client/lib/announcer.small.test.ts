import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  announce,
  getAnnouncement,
  subscribeAnnouncement,
} from "@/client/lib/announcer";

describe("announce", () => {
  test("sets the message as the current announcement", () => {
    announce("first");

    expect(getAnnouncement()?.message).toBe("first");
  });

  test("gives a repeated message a new id", () => {
    announce("same");
    const before = getAnnouncement()?.id;
    announce("same");

    expect(getAnnouncement()?.id).not.toBe(before);
  });

  test("notifies subscribers", () => {
    let calls = 0;
    const unsubscribe = subscribeAnnouncement(() => {
      calls += 1;
    });
    announce("notify");
    unsubscribe();

    expect(calls).toBe(1);
  });

  test("stops notifying after unsubscribing", () => {
    let calls = 0;
    const unsubscribe = subscribeAnnouncement(() => {
      calls += 1;
    });
    unsubscribe();
    announce("silent");

    expect(calls).toBe(0);
  });
});

describe("announce clearing", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("clears the message after a while", () => {
    announce("fades");
    jest.advanceTimersByTime(7000);

    expect(getAnnouncement()).toBeUndefined();
  });

  test("keeps the message before the time is up", () => {
    announce("lingers");
    jest.advanceTimersByTime(6999);

    expect(getAnnouncement()?.message).toBe("lingers");
  });

  test("does not clear a newer message early", () => {
    announce("old");
    jest.advanceTimersByTime(5000);
    announce("new");
    jest.advanceTimersByTime(4000);

    expect(getAnnouncement()?.message).toBe("new");
  });

  test("notifies subscribers when it clears", () => {
    let calls = 0;
    announce("clear me");
    const unsubscribe = subscribeAnnouncement(() => {
      calls += 1;
    });
    jest.advanceTimersByTime(7000);
    unsubscribe();

    expect(calls).toBe(1);
  });
});
