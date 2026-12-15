import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { AuditTreatmentSelect } from "@/client/features/stats/components/audit-treatment-select";
import type { AuditProposalTreatment } from "@/shared/api-types";

function render(value: AuditProposalTreatment = "open"): string {
  return renderToStaticMarkup(
    <AuditTreatmentSelect
      number={3}
      value={value}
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

  test("makes the word of an accepted proposal heavier", () => {
    expect(render("accepted")).toContain("font-medium");
  });

  test("does not make the word of an open proposal heavier", () => {
    expect(render("open")).not.toContain("font-medium");
  });
});
