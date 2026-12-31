import { expect, test } from "bun:test";

const INSTRUCTIONS =
  "../../src/server/infrastructure/agent/factory-stage/methods/afk-design-screen.md";

const readBoth = () =>
  Promise.all([
    Bun.file(new URL("mockup.html", import.meta.url)).text(),
    Bun.file(new URL(INSTRUCTIONS, import.meta.url)).text(),
  ]);

// 見本の幅は e2e が確かめる。指示が求める箱の書き方が、見本とずれると、e2e が通っても、エージェントの描く見本は枠に収まらない。
test.each([".narrow", ".wide", ".wide .screen", "html"])(
  "the instructions ask for every declaration of %s in the sample mockup",
  async (selector) => {
    const [sample, instructions] = await readBoth();
    const rule = sample.split(`\n      ${selector} {`)[1]?.split("}")[0] ?? "";
    const declarations = rule
      .trim()
      .replaceAll(/;\s+/g, "; ")
      .replace(/;$/, "");

    expect(declarations).not.toBe("");
    expect(instructions).toContain(`\`${declarations}\``);
  },
);

// 切り替えが動くことも e2e が確かめる。書き方が見本とずれると、動くと確かめていない書き方を、エージェントに頼むことになる。
test.each([
  '<input type="radio" name="mockup-state" id="show-after" checked>',
  '<section class="state-after">',
  "position: sticky; top: 0; z-index: 1",
  "body:has(#show-after:not(:checked)) .state-after { display: none; }",
])(
  "the instructions switch the states as the sample does: %s",
  async (part) => {
    const [sample, instructions] = await readBoth();

    expect(sample.replaceAll(/\s+/g, " ").replaceAll(" />", ">")).toContain(
      part,
    );
    expect(instructions).toContain(`\`${part}\``);
  },
);
