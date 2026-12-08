import { z } from "zod";

import type {
  ConfigDraftFormat,
  DraftIssue,
} from "@/server/application/ports/config-draft-format";
import { CLAUDE_MD_LIMITS } from "@/server/domain/claude-md";
import { COMMAND_PATTERN } from "@/server/domain/command-rules";
import {
  CHECK_NAME_PATTERN,
  CONFIG_LIMITS,
  NO_CONTROL_PATTERN,
} from "@/server/domain/config-draft";
import { repoConfigSchema } from "@/server/infrastructure/repo-config";

// 直させる指示と、失敗の文に載せる誤りの数の上限。
const MAX_ISSUES = 10;

const command = z
  .string()
  .max(CONFIG_LIMITS.commandLength)
  .regex(COMMAND_PATTERN);
const reason = z
  .string()
  .max(CONFIG_LIMITS.reasonLength)
  .regex(NO_CONTROL_PATTERN);
const path = z.string().max(CONFIG_LIMITS.pathLength).regex(NO_CONTROL_PATTERN);
const source = z
  .strictObject({
    path,
    key: z
      .string()
      .max(CONFIG_LIMITS.keyLength)
      .regex(NO_CONTROL_PATTERN)
      .nullable(),
  })
  .nullable();
const draftCommand = z.strictObject({ run: command, source, reason });
// 判断が要る点は、空白でない文字を1つ以上含む。空白だけの点は、人に見せても何も伝えないため。
const NON_BLANK_PATTERN = /\S/;
const reviewPoint = z
  .string()
  .min(1)
  .max(CONFIG_LIMITS.reviewPointLength)
  .regex(NO_CONTROL_PATTERN)
  .regex(NON_BLANK_PATTERN);

const agentDraftSchema = z.strictObject({
  setup: z.array(draftCommand).max(CONFIG_LIMITS.setupCommands),
  checks: z
    .array(
      draftCommand.extend({
        name: z
          .string()
          .max(CONFIG_LIMITS.checkNameLength)
          .regex(CHECK_NAME_PATTERN),
      }),
    )
    .max(CONFIG_LIMITS.checks),
  prTemplate: path.nullable(),
  protectedPaths: z.array(path).max(CONFIG_LIMITS.protectedPaths),
  excluded: z
    .array(z.strictObject({ run: command, reason }))
    .max(CONFIG_LIMITS.excluded),
  reviewPoints: z.array(reviewPoint).max(CONFIG_LIMITS.reviewPoints),
  // `CLAUDE.md` の部品は、設定の案とは別に、ゆるく読む(`claudeMdSchema`)。ここでは鍵だけを受ける。
  claudeMd: z.unknown().optional(),
});

// `CLAUDE.md` の部品の形。文の中身と長さは確かめない(ファクトリーの仕上げ `finishClaudeMd` が、通らない行を外す)。
// `language` は、`ja` と `en` に限らず、文字列ならそのまま読む(`ja` 以外は英語の見出しになる)。エージェントに渡す形(JSON Schema)は、`ja` と `en` に絞る。
// 形に合わなければ null として読み、直させない。直させる1回を付け足しのために使わず、直させて設定の案まで壊れることを避けるため。
const claudeMdSchema = z.object({
  language: z.string(),
  overview: z.string(),
  commands: z.array(z.object({ purpose: z.string(), run: z.string() })),
  conventions: z.array(z.string()),
  pointers: z.array(z.object({ path: z.string(), about: z.string() })),
});

// エージェントに渡す形。上の zod と同じ鍵と上限にする。
const commandJson = {
  type: "string",
  maxLength: CONFIG_LIMITS.commandLength,
  pattern: COMMAND_PATTERN.source,
};
const pathJson = { type: "string", maxLength: CONFIG_LIMITS.pathLength };
const sourceJson = {
  type: ["object", "null"],
  properties: {
    path: pathJson,
    key: {
      type: ["string", "null"],
      maxLength: CONFIG_LIMITS.keyLength,
    },
  },
  required: ["path", "key"],
  additionalProperties: false,
};
// 理由とパスの JSON Schema は、制御文字の禁止を書かず、zod より緩くしている。
// `\P{Cc}` は u フラグが要り、JSON Schema の pattern では移植できないため。
// 制御文字は zod が断り、直させる指示でエージェントに直してもらう。
const reasonJson = { type: "string", maxLength: CONFIG_LIMITS.reasonLength };
const commandEntryJson = {
  type: "object",
  properties: { run: commandJson, source: sourceJson, reason: reasonJson },
  required: ["run", "source", "reason"],
  additionalProperties: false,
};

// `CLAUDE.md` の部品の形。上限は `CLAUDE_MD_LIMITS` と、`run` は設定のコマンドと同じ値にする。
// 上限は、エージェントへの手がかりである。超えた行は、zod では断らず、ファクトリーの仕上げが外す。
const claudeMdJson = {
  type: ["object", "null"],
  properties: {
    language: { enum: ["ja", "en"] },
    overview: { type: "string", maxLength: CLAUDE_MD_LIMITS.overviewLength },
    commands: {
      type: "array",
      maxItems: CLAUDE_MD_LIMITS.commands,
      items: {
        type: "object",
        properties: {
          purpose: {
            type: "string",
            maxLength: CLAUDE_MD_LIMITS.purposeLength,
          },
          run: commandJson,
        },
        required: ["purpose", "run"],
        additionalProperties: false,
      },
    },
    conventions: {
      type: "array",
      maxItems: CLAUDE_MD_LIMITS.conventions,
      items: { type: "string", maxLength: CLAUDE_MD_LIMITS.conventionLength },
    },
    pointers: {
      type: "array",
      maxItems: CLAUDE_MD_LIMITS.pointers,
      items: {
        type: "object",
        properties: {
          path: pathJson,
          about: { type: "string", maxLength: CLAUDE_MD_LIMITS.aboutLength },
        },
        required: ["path", "about"],
        additionalProperties: false,
      },
    },
  },
  required: ["language", "overview", "commands", "conventions", "pointers"],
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
        maxItems: CONFIG_LIMITS.setupCommands,
        items: commandEntryJson,
      },
      checks: {
        type: "array",
        minItems: 0,
        maxItems: CONFIG_LIMITS.checks,
        items: {
          ...commandEntryJson,
          properties: {
            ...commandEntryJson.properties,
            name: {
              type: "string",
              maxLength: CONFIG_LIMITS.checkNameLength,
              pattern: CHECK_NAME_PATTERN.source,
            },
          },
          required: ["name", "run", "source", "reason"],
        },
      },
      prTemplate: {
        type: ["string", "null"],
        maxLength: CONFIG_LIMITS.pathLength,
      },
      protectedPaths: {
        type: "array",
        maxItems: CONFIG_LIMITS.protectedPaths,
        items: pathJson,
      },
      excluded: {
        type: "array",
        maxItems: CONFIG_LIMITS.excluded,
        items: {
          type: "object",
          properties: { run: commandJson, reason: reasonJson },
          required: ["run", "reason"],
          additionalProperties: false,
        },
      },
      reviewPoints: {
        type: "array",
        maxItems: CONFIG_LIMITS.reviewPoints,
        items: {
          type: "string",
          minLength: 1,
          maxLength: CONFIG_LIMITS.reviewPointLength,
          pattern: NON_BLANK_PATTERN.source,
        },
      },
      claudeMd: claudeMdJson,
    },
    required: [
      "setup",
      "checks",
      "prTemplate",
      "protectedPaths",
      "excluded",
      "reviewPoints",
      "claudeMd",
    ],
    additionalProperties: false,
  }),
  parse(value) {
    const parsed = agentDraftSchema.safeParse(value);
    if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
    const { claudeMd: rawClaudeMd, ...config } = parsed.data;
    const claudeMd = claudeMdSchema.safeParse(rawClaudeMd);
    const draft = {
      ...config,
      claudeMd: claudeMd.success ? claudeMd.data : null,
    };
    // 検証が空の案は、設定のファイルの形(`checks` は1つ以上)に合わないが、形の誤りではない。
    // 案作りが、ファクトリーの仕上げの後に、承認待ちにするか、検証なし(`no_checks`)にするかを決める(`isWithoutChecks`)。
    if (draft.checks.length === 0) return { ok: true, draft };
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
