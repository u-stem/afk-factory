import { describe, expect, test } from "bun:test";

import {
  literalLaunches,
  misplacedPrompts,
  staleNames,
  staleWrappers,
  unregisteredPrompts,
} from "./registration";

const PROMPTS = "application/run-prompts.ts";
const OTHER = "application/run.ts";

describe("unregisteredPrompts", () => {
  const files = [
    {
      path: PROMPTS,
      text: "export type Form = 1; export function newPrompt() {} export const PART = 1;",
    },
    { path: OTHER, text: "export const other = 1;" },
  ];

  test("finds an export that is neither a target nor a part", () => {
    expect(unregisteredPrompts(files, new Set(["PART"]))).toEqual([
      expect.stringContaining(`${PROMPTS}: newPrompt `),
    ]);
  });

  test("accepts types and registered exports", () => {
    expect(unregisteredPrompts(files, new Set(["PART", "newPrompt"]))).toEqual(
      [],
    );
  });
});

describe("staleNames", () => {
  test("finds a registered name that is no longer exported", () => {
    const files = [{ path: PROMPTS, text: "export const PART = 1;" }];

    expect(staleNames(files, new Set(["PART", "gonePrompt"]))).toEqual([
      "gonePrompt",
    ]);
  });
});

describe("staleWrappers", () => {
  // `askPrText` のほかの、今の一覧と合う関数。
  const others = {
    path: "application/others.ts",
    text: "function investigate(c: C, prompt: P) {} function reviewPullRequest(c: C, prompt: P) {}",
  };

  test.each([
    ["a function", "export async function askPrText<T>(c: C, prompt: P) {}"],
    ["an arrow function", "const askPrText = (c: C, prompt: P) => c;"],
  ])("accepts a wrapper that takes the prompt there (%s)", (_case, text) => {
    expect(staleWrappers([{ path: OTHER, text }, others])).toEqual([]);
  });

  test.each([
    ["a renamed function", "function askText(c: C, prompt: P) {}"],
    ["reordered parameters", "function askPrText(prompt: P, c: C) {}"],
    ["a removed parameter", "function askPrText(c: C) {}"],
    ["a value that is not a function", "const askPrText = other;"],
  ])("finds a wrapper that no longer matches (%s)", (_case, text) => {
    expect(staleWrappers([{ path: OTHER, text }, others])).toEqual([
      expect.stringContaining("askPrText: "),
    ]);
  });
});

describe("misplacedPrompts", () => {
  test.each([
    ["a function", "export function newPrompt() {}", "newPrompt"],
    ["a constant", 'export const NEW_PROMPT = "";', "NEW_PROMPT"],
    ["a renamed export", "const a = 1; export { a as aPrompt };", "aPrompt"],
  ])("finds a prompt outside the prompt files (%s)", (_case, text, name) => {
    expect(misplacedPrompts([{ path: OTHER, text }], new Set())).toEqual([
      expect.stringContaining(`${OTHER}: ${name} `),
    ]);
  });

  test.each([
    ["in a prompt file", PROMPTS, "export function newPrompt() {}"],
    ["with an allowed name", OTHER, "export function pickForPrompt() {}"],
    ["with another name", OTHER, "export const PROMPT_MAX = 1;"],
  ])("accepts an export %s", (_case, path, text) => {
    expect(
      misplacedPrompts([{ path, text }], new Set(["pickForPrompt"])),
    ).toEqual([]);
  });
});

describe("literalLaunches", () => {
  test.each([
    ["a string", 'session.work("続けて", "build")'],
    ["a template", "context.session.read(`${a} を読む`)"],
    ["an optional call", 'session?.answer("答えて")'],
    ["a branch", 'session.work(first ? taskPrompt() : "続けて")'],
    ["a joined string", 'session.answerKeepingCache(aPrompt() + "続けて")'],
    ["joined lines", 'session.work([aPrompt(), "続けて"].join("\\n"))'],
    ["a constant", 'const text = "続けて"; session.work(text)'],
    ["a prompt callback", 'askInForm(s, { prompt: async () => "答えて" })'],
    [
      "a prompt callback with a body",
      'askInForm(s, { prompt: () => { return "答えて"; } })',
    ],
    ["a prompt method", 'askInForm(s, { prompt() { return "答えて"; } })'],
    [
      "a prompt function expression",
      'askInForm(s, { prompt: function () { return "答えて"; } })',
    ],
    [
      "a prompt function in a constant",
      'const p = () => "答えて"; askInForm(s, { prompt: p })',
    ],
    [
      "a declared prompt function",
      'function p() { return "答えて"; } askInForm(s, { prompt: p })',
    ],
    [
      "a shorthand prompt",
      'const prompt = async () => "答えて"; askInForm(s, { prompt })',
    ],
    ["a wrapper argument", 'askPrText(c, async () => "書いて", reader)'],
    [
      "a constant passed to a wrapper",
      'const p = () => "書いて"; askPrText(c, p, reader)',
    ],
    ["an investigation", 'investigate(c, () => "調べて")'],
    ["a review", "reviewPullRequest(c, () => `${aPrompt()} 見て`)"],
    [
      "a function of the same file",
      'function task() { return "調べて"; } session.work(task(), "build")',
    ],
    [
      "a function called through another function",
      'function inner() { return [aPrompt(), "見て"].join("\\n"); } function task(k) { switch (k) { case "a": return inner(); default: return aPrompt(); } } s.work(first ? task(k) : A_PROMPT)',
    ],
    [
      "a field whose name ends with Prompt",
      'const KIT = { reportPrompt: (a) => [bPrompt(a), "書いて"].join("\\n") }',
    ],
    [
      "a method whose name ends with Prompt",
      'const KIT = { reportPrompt() { return "書いて"; } }',
    ],
  ])("finds text written at the launch (%s)", (_case, text) => {
    expect(literalLaunches([{ path: OTHER, text }])).toEqual([
      expect.stringContaining(`${OTHER}: `),
    ]);
  });

  test.each([
    ["a prompt function", 'session.work(taskPrompt("a"), "build")'],
    ["an imported constant", "session.work(CONTINUE_PROMPT)"],
    ["prompts joined by blank lines", "session.work(`${a()}\\n\\n${b()}`)"],
    ["a constant that names itself", "const a = b; const b = a; s.work(a)"],
    ["a prompt callback", "askInForm(s, { prompt: (form) => aPrompt(form) })"],
    ["a shorthand parameter", "(prompt) => askInForm(s, { prompt })"],
    ["a wrapper argument", "askPrText(c, async (form) => aPrompt(form), r)"],
    ["another wrapper argument", 'askPrText("a", (form) => aPrompt(form), r)'],
    ["another function", 'write("続けて", () => "続けて")'],
    ["another field", 'askInForm(s, { title: "a", label() { return "b"; } })'],
    ["another method", 'log.write("続けて")'],
    [
      "a function of the same file",
      'function task(a) { return aPrompt(a); } session.work(task("a"))',
    ],
    [
      "functions that call each other",
      "function a() { return b(); } function b() { return a(); } s.work(a())",
    ],
    [
      "a return of a function inside",
      'function task(a) { const n = a.map((one) => { return "名前"; }); return aPrompt(n); } s.work(task(a))',
    ],
    [
      "a return of a declared function inside",
      'function task(a) { function name() { return "名前"; } return aPrompt(name()); } s.work(task(a))',
    ],
    [
      "a return of a function expression inside",
      'function task(a) { const n = a.map(function () { return "名前"; }); return aPrompt(n); } s.work(task(a))',
    ],
    [
      "a return of a method inside",
      'function task(a) { const n = { name() { return "名前"; } }; return aPrompt(n); } s.work(task(a))',
    ],
    [
      "a return of a getter inside",
      'function task(a) { const n = { get name() { return "名前"; } }; return aPrompt(n); } s.work(task(a))',
    ],
    [
      "a return of a class method inside",
      'function task(a) { class N { name() { return "名前"; } } return aPrompt(new N()); } s.work(task(a))',
    ],
    [
      "a return of a private method inside",
      'function task(a) { class N { #name() { return "名前"; } } return aPrompt(new N()); } s.work(task(a))',
    ],
    [
      "a field whose name ends with Prompt",
      "({ reportPrompt: (a) => bPrompt(a) })",
    ],
    ["an environment variable", '({ GIT_TERMINAL_PROMPT: "0" })'],
  ])("accepts a launch without written text (%s)", (_case, text) => {
    expect(literalLaunches([{ path: OTHER, text }])).toEqual([]);
  });
});
