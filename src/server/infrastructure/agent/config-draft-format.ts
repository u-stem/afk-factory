import { z } from "zod";

import type {
  ConfigDraftFormat,
  DraftIssue,
} from "@/server/application/ports/config-draft-format";
import { repoConfigSchema } from "@/server/infrastructure/repo-config";

// 案の上限。帯と PR の本文に収まり、エージェントに十分な幅にする。
const MAX_SETUP_COMMANDS = 10;
const MAX_CHECKS = 20;
const MAX_COMMAND_LENGTH = 200;
const MAX_REASON_LENGTH = 300;
const MAX_PATH_LENGTH = 200;
const MAX_KEY_LENGTH = 100;
const MAX_PROTECTED_PATHS = 20;
const MAX_EXCLUDED = 20;
// 直させる指示と、失敗の文に載せる誤りの数の上限。
const MAX_ISSUES = 10;

// コマンドは、印字できる ASCII(0x20〜0x7E)だけにする。改行と制御文字を入れないため。
// 空白だけのコマンドも断るので、空白でない文字を1つ以上求める。
const COMMAND = /^ *[\x21-\x7E][\x20-\x7E]*$/;
// 制御文字を含まない文。理由とパスは、日本語を許す。
const NO_CONTROL = /^\P{Cc}+$/u;
const CHECK_NAME = /^[A-Za-z0-9._-]{1,40}$/;

const command = z.string().max(MAX_COMMAND_LENGTH).regex(COMMAND);
const reason = z.string().max(MAX_REASON_LENGTH).regex(NO_CONTROL);
const path = z.string().max(MAX_PATH_LENGTH).regex(NO_CONTROL);
const source = z
  .strictObject({
    path,
    key: z.string().max(MAX_KEY_LENGTH).regex(NO_CONTROL).nullable(),
  })
  .nullable();
const draftCommand = z.strictObject({ run: command, source, reason });

const agentDraftSchema = z.strictObject({
  setup: z.array(draftCommand).max(MAX_SETUP_COMMANDS),
  checks: z
    .array(draftCommand.extend({ name: z.string().regex(CHECK_NAME) }))
    .min(1)
    .max(MAX_CHECKS),
  prTemplate: path.nullable(),
  protectedPaths: z.array(path).max(MAX_PROTECTED_PATHS),
  excluded: z.array(z.strictObject({ run: command, reason })).max(MAX_EXCLUDED),
});

// エージェントに渡す形。上の zod と同じ鍵と上限にする。
const commandJson = {
  type: "string",
  maxLength: MAX_COMMAND_LENGTH,
  pattern: COMMAND.source,
};
const pathJson = { type: "string", maxLength: MAX_PATH_LENGTH };
const sourceJson = {
  type: ["object", "null"],
  properties: {
    path: pathJson,
    key: {
      type: ["string", "null"],
      maxLength: MAX_KEY_LENGTH,
    },
  },
  required: ["path", "key"],
  additionalProperties: false,
};
// 理由とパスの JSON Schema は、制御文字の禁止を書かず、zod より緩くしている。
// `\P{Cc}` は u フラグが要り、JSON Schema の pattern では移植できないため。
// 制御文字は zod が断り、直させる指示でエージェントに直してもらう。
const reasonJson = { type: "string", maxLength: MAX_REASON_LENGTH };
const commandEntryJson = {
  type: "object",
  properties: { run: commandJson, source: sourceJson, reason: reasonJson },
  required: ["run", "source", "reason"],
  additionalProperties: false,
};

// zod の場所を、`.` でつないだ文にする。場所はスキーマの鍵と配列の番号だけなので、エージェントの文を含まない。
function issuesOf(error: z.ZodError): DraftIssue[] {
  return error.issues.slice(0, MAX_ISSUES).map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
  }));
}

/** 設定の案の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const CONFIG_DRAFT_FORMAT: ConfigDraftFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      setup: {
        type: "array",
        maxItems: MAX_SETUP_COMMANDS,
        items: commandEntryJson,
      },
      checks: {
        type: "array",
        minItems: 1,
        maxItems: MAX_CHECKS,
        items: {
          ...commandEntryJson,
          properties: {
            ...commandEntryJson.properties,
            name: { type: "string", pattern: CHECK_NAME.source },
          },
          required: ["name", "run", "source", "reason"],
        },
      },
      prTemplate: {
        type: ["string", "null"],
        maxLength: MAX_PATH_LENGTH,
      },
      protectedPaths: {
        type: "array",
        maxItems: MAX_PROTECTED_PATHS,
        items: pathJson,
      },
      excluded: {
        type: "array",
        maxItems: MAX_EXCLUDED,
        items: {
          type: "object",
          properties: { run: commandJson, reason: reasonJson },
          required: ["run", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["setup", "checks", "prTemplate", "protectedPaths", "excluded"],
    additionalProperties: false,
  }),
  parse(value) {
    const parsed = agentDraftSchema.safeParse(value);
    if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
    const draft = parsed.data;
    // 設定のファイルの形の SSOT(`repoConfigSchema`)でも確かめる。案の形はそれより厳しいので、ここで落ちるのは2つの形の食い違いである。
    // エージェントに直させても直らないので、投げる。案作りは、思わぬ失敗(`unexpected_error`)にしてログに残す。
    repoConfigSchema.parse({
      setup: draft.setup.map((entry) => entry.run),
      checks: draft.checks.map(({ name, run }) => ({ name, run })),
      prTemplate: draft.prTemplate,
      protectedPaths: draft.protectedPaths,
    });
    return { ok: true, draft };
  },
};
