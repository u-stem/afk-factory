import { expect, test } from "bun:test";

const INSTRUCTIONS =
  "../../src/server/infrastructure/agent/factory-stage/methods/afk-design-screen.md";

const readBoth = () =>
  Promise.all([
    Bun.file(new URL("mockup.html", import.meta.url)).text(),
    Bun.file(new URL(INSTRUCTIONS, import.meta.url)).text(),
  ]);

// 見本の幅は e2e が確かめる。指示が求める箱の書き方が、見本とずれると、e2e が通っても、エージェントの描く見本は枠に収まらない。
test.each([".narrow", ".wide", ".wide .screen", "html", ".widths"])(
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
  "@media (max-width: 560px) { .widths > .on-phone { order: -1; } }",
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

// 見本の切り替えは、狭い幅でも2行に収まる。状態がもっと多い見本は、見本の余白のままだと、切り替えの下にフォーカスが隠れる。
test("the instructions ask for more room when the switch wraps to three lines or more", async () => {
  const [, instructions] = await readBoth();

  expect(instructions).toContain(
    "狭い幅で切り替えが3行以上に折り返すなら、3行目から1行ごとに 40px を足す。",
  );
});

// 画面より前に説明があると、最初の枠が説明で埋まる。
test("the notes fold at the end of the body, in the sample and in the instructions", async () => {
  const [sample, instructions] = await readBoth();

  // `<body>` は切り替えから始まり、最後の画面の後に、説明が1つだけある。
  expect(sample.replaceAll(/\s+/g, " ")).toMatch(
    /<body> <fieldset.*<\/section> <details> <summary>この見本について<\/summary> <ul>.*<\/ul> <\/details> <\/body>/,
  );
  expect(instructions).toContain(
    "`<body>` の最後の `<details>` に畳む。`<summary>` は「この見本について」にする",
  );
});

// ほかの要素で囲むと、切り替えは、その要素が流れて消えるときに一緒に消える。
test("the switch sits right under the body, in the sample and in the instructions", async () => {
  const [sample, instructions] = await readBoth();
  const parents: string[] = [];
  let depth: string[] = [];
  new HTMLRewriter()
    .on("body, body *", {
      element(element) {
        if (element.tagName === "fieldset") parents.push(...depth.slice(-1));
        if (!element.canHaveContent) return;
        depth.push(element.tagName);
        element.onEndTag(() => {
          depth = depth.slice(0, -1);
        });
      },
    })
    .transform(sample);

  expect(parents).toEqual(["body"]);
  expect(instructions).toContain("`<body>` の直下で、");
});
