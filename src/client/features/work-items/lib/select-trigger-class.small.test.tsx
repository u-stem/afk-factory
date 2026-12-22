import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Select, SelectTrigger } from "@/client/components/ui/select";
import { SELECT_TRIGGER_CLASS } from "@/client/features/work-items/lib/select-trigger-class";

// 高さは、選択欄では大きさの属性で決まる。幅は、置く側が決める。
const OWN_CLASSES = ["h-9", "w-full", "min-w-0"];

describe("SELECT_TRIGGER_CLASS", () => {
  test("has only the classes of the select trigger, apart from the size", () => {
    const html = renderToStaticMarkup(
      <Select>
        <SelectTrigger />
      </Select>,
    );
    const trigger = /<button[^>]* class="(?<classes>[^"]*)"/.exec(html);
    const known = trigger?.groups?.["classes"]?.split(" ") ?? [];

    expect(known).toContain("border-input");
    expect(
      SELECT_TRIGGER_CLASS.split(" ").filter((name) => !known.includes(name)),
    ).toEqual(OWN_CLASSES);
  });
});
