import { describe, expect, test } from "bun:test";

import { killGroup } from "@/cli/service/kill-group";

describe("killGroup", () => {
  test("sends SIGKILL to the group of the child", () => {
    const sent: [number, string][] = [];

    killGroup({ pid: 4242, kill: () => {} }, (pid, signal) => {
      sent.push([pid, signal]);
    });

    expect(sent).toEqual([[-4242, "SIGKILL"]]);
  });

  test("does not touch the child itself when the group was signalled", () => {
    const killed: string[] = [];

    killGroup({ pid: 4242, kill: (signal) => killed.push(signal) }, () => {});

    expect(killed).toEqual([]);
  });

  test("kills the child itself when the group cannot be signalled", () => {
    const killed: string[] = [];

    killGroup({ pid: 4242, kill: (signal) => killed.push(signal) }, () => {
      throw new Error("no such group");
    });

    expect(killed).toEqual(["SIGKILL"]);
  });
});
