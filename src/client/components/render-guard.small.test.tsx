import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RenderGuard } from "@/client/components/render-guard";

function guard(failed: boolean, resetKey = "run-1") {
  const props = { resetKey, fallback: "fallback", children: "children" };
  const instance = new RenderGuard(props);
  if (failed) instance.state = { failed: true, key: resetKey };
  return { props, instance };
}

describe("RenderGuard", () => {
  test("renders the children while nothing failed", () => {
    expect(
      renderToStaticMarkup(
        <RenderGuard resetKey="run-1" fallback="fallback">
          children
        </RenderGuard>,
      ),
    ).toBe("children");
  });

  test("marks the state as failed when a child throws", () => {
    expect(RenderGuard.getDerivedStateFromError()).toEqual({ failed: true });
  });

  test("renders the fallback once it failed", () => {
    const { instance } = guard(true);

    expect(instance.render()).toBe("fallback");
  });

  test("renders the children when it did not fail", () => {
    const { instance } = guard(false);

    expect(instance.render()).toBe("children");
  });

  test("keeps the failed state while the key is the same", () => {
    const { props } = guard(true);

    expect(
      RenderGuard.getDerivedStateFromProps(props, {
        failed: true,
        key: "run-1",
      }),
    ).toBeNull();
  });

  test("clears the failed state when the key changes", () => {
    const { props } = guard(true, "run-2");

    expect(
      RenderGuard.getDerivedStateFromProps(props, {
        failed: true,
        key: "run-1",
      }),
    ).toEqual({ failed: false, key: "run-2" });
  });
});
