import { describe, expect, test } from "bun:test";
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
