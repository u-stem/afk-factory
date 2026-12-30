import { expect, test } from "bun:test";

const INSTRUCTIONS =
  "../../src/server/infrastructure/agent/factory-stage/methods/afk-design-screen.md";

// 見本の幅は e2e が確かめる。指示が求める箱の書き方が、見本とずれると、e2e が通っても、エージェントの描く見本は枠に収まらない。
test.each([".narrow", ".wide", ".wide .screen"])(
  "the instructions ask for every declaration of %s in the sample mockup",
  async (selector) => {
    const [sample, instructions] = await Promise.all([
      Bun.file(new URL("mockup.html", import.meta.url)).text(),
      Bun.file(new URL(INSTRUCTIONS, import.meta.url)).text(),
    ]);
    const rule = sample.split(`\n      ${selector} {`)[1]?.split("}")[0] ?? "";
    const declarations = rule
      .trim()
      .replaceAll(/;\s+/g, "; ")
      .replace(/;$/, "");

    expect(declarations).not.toBe("");
    expect(instructions).toContain(`\`${declarations}\``);
  },
);
