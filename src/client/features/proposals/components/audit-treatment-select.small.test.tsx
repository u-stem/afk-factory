import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { AuditTreatmentSelect } from "@/client/features/proposals/components/audit-treatment-select";
import type { AuditProposalTreatment } from "@/shared/api-types";

function render(value: AuditProposalTreatment = "open", bold = false): string {
  return renderToStaticMarkup(
    <AuditTreatmentSelect
      number={3}
      value={value}
      bold={bold}
      onChange={() => undefined}
    />,
  );
}

describe("AuditTreatmentSelect", () => {
  test("names the control after the proposal for assistive technology", () => {
    expect(render()).toContain('aria-label="案 #3 の扱い"');
  });

  test("is a combobox that the keyboard can operate", () => {
    expect(render()).toContain('role="combobox"');
  });

  test.each([
    ["open", "未決"],
    ["accepted", "対応する"],
    ["dismissed", "見送る"],
  ] as const)("shows the word of %s in the control", (value, label) => {
    expect(render(value)).toContain(label);
  });

  test("hides the icon from assistive technology", () => {
    expect(render("accepted")).toContain('aria-hidden="true"');
  });

  test("makes the word heavier when it is asked to", () => {
    expect(render("accepted", true)).toContain("font-medium");
  });

  test("does not make the word heavier otherwise", () => {
    expect(render("accepted", false)).not.toContain("font-medium");
  });

  test("marks the control with the number of the proposal for the focus to find", () => {
    expect(render()).toContain('data-audit-treatment="3"');
  });
});
