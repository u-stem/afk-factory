import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { strictJsonSchema } from "@/server/infrastructure/agent/codex-schema";

const INFRASTRUCTURE = join(import.meta.dir, "..");

// 厳格な形で使える語。ほかの語を1つでも渡すと、API が起動ごと断る。
// https://developers.openai.com/api/docs/guides/structured-outputs の「Supported schemas」から写した(2027-01-02)。
const SUPPORTED = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "const",
  "anyOf",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "multipleOf",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minItems",
  "maxItems",
]);

// 厳格な形で受けられない所を、場所の名前で返す。`properties` の中は、項目の名前なので、語とみなさない。
function looseParts(schema: unknown, path: string): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap((part, index) =>
      looseParts(part, `${path}[${index}]`),
    );
  }
  if (typeof schema !== "object" || schema === null) return [];
  const words = new Map<string, unknown>(Object.entries(schema));
  const fields = Object.entries(words.get("properties") ?? {});
  const closed =
    words.get("type") !== "object" ||
    (words.get("additionalProperties") === false &&
      JSON.stringify(words.get("required")) ===
        JSON.stringify(fields.map(([name]) => name)));
  return [
    ...(closed ? [] : [path]),
    ...Array.from(words).flatMap(([word, part]) => {
      const at = `${path}.${word}`;
      if (!SUPPORTED.has(word)) return [at];
      if (word === "properties") {
        return fields.flatMap(([name, field]) =>
          looseParts(field, `${at}.${name}`),
        );
      }
      return word === "items" || word === "anyOf" ? looseParts(part, at) : [];
    }),
  ];
}

// 書き出した値の中から、JSON Schema の文字列を、場所の名前と組で返す。
function schemasIn(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") {
    return value.startsWith('{"') ? [[path, value]] : [];
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, part]) =>
    schemasIn(part, `${path}.${name}`),
  );
}

// 頼む形を作るファイルと、そのファイルが書き出す形を返す。形を足した人が、ここに書き足さなくても、確かめる対象に入る。
async function askedForms(): Promise<Map<string, [string, string][]>> {
  const forms = new Map<string, [string, string][]>();
  for await (const file of new Bun.Glob("**/*.ts").scan(INFRASTRUCTURE)) {
    if (file.includes(".test.")) continue;
    const path = join(INFRASTRUCTURE, file);
    const source = await Bun.file(path).text();
    if (!/(?<!function )toAgentJsonSchema\(/u.test(source)) continue;
    forms.set(file, schemasIn(await import(path), file));
  }
  return forms;
}

describe("the forms that an agent is asked for", () => {
  test("all keep to the strict form", async () => {
    const forms = Array.from((await askedForms()).values()).flat();
    expect(
      forms.flatMap(([path, schema]) =>
        looseParts(JSON.parse(strictJsonSchema(schema)), path),
      ),
    ).toEqual([]);
  });

  // 書き出していない形は、上のテストから見えない。
  test("are all exported by the file that makes them", async () => {
    const forms = Array.from(await askedForms());
    expect(
      forms.flatMap(([file, found]) => (found.length === 0 ? [file] : [])),
    ).toEqual([]);
  });
});
