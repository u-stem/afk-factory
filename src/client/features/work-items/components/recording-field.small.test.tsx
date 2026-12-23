import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordingField } from "@/client/features/work-items/components/recording-field";

const ERROR = "変えられるのは、着手待ちと保留の間だけです。";

function render(show: boolean, error?: string): string {
  return renderToStaticMarkup(
    <RecordingField
      id="recording"
      show={show}
      checked
      onChange={() => {}}
      elementRef={() => {}}
      error={error}
      errorId="recording-error"
    />,
  );
}

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

describe("RecordingField", () => {
  test("shows the checkbox without an error while the conditions hold", () => {
    const html = render(true);

    expect(html).toContain('role="checkbox"');
    expect(html).not.toContain('aria-invalid="');
    expect(textOf(html)).not.toContain(ERROR);
  });

  test("renders nothing while the conditions do not hold and there is no error", () => {
    expect(render(false)).toBe("");
  });

  // 着手された後に保存が断られると、出す条件から外れたまま、エラーが付く。
  test("shows the checkbox and the error even while the conditions do not hold", () => {
    const html = render(false, ERROR);

    expect(html).toMatch(/<button\b[^>]*role="checkbox"[^>]*>/);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/aria-describedby="[^"]* recording-error"/);
    expect(textOf(html)).toContain(ERROR);
  });
});
