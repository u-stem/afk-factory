import { describe, expect, test } from "bun:test";

import {
  computeSendBacks,
  gateRedoRouteOf,
} from "@/server/domain/metrics-send-backs";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs.test-support";

describe("gateRedoRouteOf", () => {
  test("puts a design redo on the design gate", () => {
    expect(gateRedoRouteOf("design", true)).toBe("design_gate_to_design");
  });

  test("puts a requirements redo of a run without a design on the requirements gate", () => {
    expect(gateRedoRouteOf("requirements", false)).toBe(
      "requirements_gate_to_requirements",
    );
  });

  test("puts a requirements redo of a run that wrote a design on the design gate", () => {
    expect(gateRedoRouteOf("requirements", true)).toBe(
      "design_gate_to_requirements",
    );
  });
});

describe("computeSendBacks", () => {
  test("counts nothing without records", () => {
    expect(computeSendBacks(EMPTY_SEND_BACK_INPUT)).toEqual({
      gateRedos: {
        requirements_gate_to_requirements: { count: 0, gateArrivals: 0 },
        design_gate_to_design: { count: 0, gateArrivals: 0 },
        design_gate_to_requirements: { count: 0, gateArrivals: 0 },
      },
      changeRequests: {
        count: 0,
        byKind: {
          screen: 0,
          conflict: 0,
          auto_conflict: 0,
          auto_ci: 0,
          review_comment: 0,
          review: 0,
          issue_comment: 0,
          review_finding: 0,
          delegated: 0,
          delegated_conflict: 0,
        },
        pullRequests: 0,
      },
      pullRequestRedos: {
        count: 0,
        byCloseReason: {
          intent: 0,
          approach: 0,
          defect: 0,
          too_big: 0,
          other: 0,
          unset: 0,
        },
        pullRequests: 0,
      },
    });
  });

  test("counts each route apart, with the arrivals at the gate it came from", () => {
    const { gateRedos } = computeSendBacks({
      ...EMPTY_SEND_BACK_INPUT,
      gateRedos: [
        "requirements_gate_to_requirements",
        "design_gate_to_requirements",
        "design_gate_to_design",
        "design_gate_to_design",
      ],
      gateArrivals: { requirements: 5, design: 3 },
    });

    expect(gateRedos).toEqual({
      requirements_gate_to_requirements: { count: 1, gateArrivals: 5 },
      design_gate_to_design: { count: 2, gateArrivals: 3 },
      design_gate_to_requirements: { count: 1, gateArrivals: 3 },
    });
  });

  test("counts a request once in each kind it holds", () => {
    const { changeRequests } = computeSendBacks({
      ...EMPTY_SEND_BACK_INPUT,
      changeRequestKinds: [
        ["review_comment", "review_comment", "review"],
        ["auto_conflict"],
        [],
      ],
      pullRequestsInReview: 4,
    });

    expect(changeRequests).toEqual({
      count: 3,
      byKind: {
        screen: 0,
        conflict: 0,
        auto_conflict: 1,
        auto_ci: 0,
        review_comment: 1,
        review: 1,
        issue_comment: 0,
        review_finding: 0,
        delegated: 0,
        delegated_conflict: 0,
      },
      pullRequests: 4,
    });
  });

  test("counts the retries by close reason, an unset reason apart", () => {
    const { pullRequestRedos } = computeSendBacks({
      ...EMPTY_SEND_BACK_INPUT,
      pullRequestRedos: ["intent", "intent", null, "too_big"],
      pullRequestsInReview: 6,
    });

    expect(pullRequestRedos).toEqual({
      count: 4,
      byCloseReason: {
        intent: 2,
        approach: 0,
        defect: 0,
        too_big: 1,
        other: 0,
        unset: 1,
      },
      pullRequests: 6,
    });
  });
});
