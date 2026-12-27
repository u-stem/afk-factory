import { describe, expect, test } from "bun:test";

import { runsTotalCostText, totalCostText } from "@/shared/total-cost-text";

const costs = (...amounts: number[]) => amounts.map((costUsd) => ({ costUsd }));

describe("totalCostText", () => {
  test("adds up the costs before it rounds them", () => {
    expect(totalCostText(costs(1.004, 1.004))).toBe("合計 $2.01");
  });

  test("shows the cost of a single item, which is not on the same screen", () => {
    expect(totalCostText(costs(2.4, 0))).toBe("合計 $2.40");
  });

  test.each([
    ["nothing is listed", costs()],
    ["nothing has cost anything yet", costs(0, 0)],
    ["the total is less than a cent", costs(0.001, 0.002)],
  ])("is left out when %s", (_, items) => {
    expect(totalCostText(items)).toBeUndefined();
  });

  test("counts an item of an older server, which has no cost, as zero", () => {
    expect(totalCostText([{}, { costUsd: 1.5 }])).toBe("合計 $1.50");
  });
});

describe("runsTotalCostText", () => {
  test("adds up the runs", () => {
    expect(runsTotalCostText(costs(2.29, 0.61, 0.74, 14.5))).toBe(
      "合計 $18.14",
    );
  });

  test.each([
    ["there is no run", costs()],
    ["there is one run", costs(7.9)],
    ["only one of the runs has cost anything", costs(0, 7.9)],
    ["the other run has cost less than a cent", costs(0.001, 7.9)],
    ["no run has cost anything", costs(0, 0)],
  ])("is left out when %s, as a run already shows the amount", (_, runs) => {
    expect(runsTotalCostText(runs)).toBeUndefined();
  });
});
