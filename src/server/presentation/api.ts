import { STATUS_CODES } from "node:http";

import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { z } from "zod";

import type { AcceptCiExposure } from "@/server/application/accept-ci-exposure";
import type { AddProduct } from "@/server/application/add-product";
import type { AddRepository } from "@/server/application/add-repository";
import type { AddWorkItem } from "@/server/application/add-work-item";
import type { ApproveDraft } from "@/server/application/approve-draft";
import type { ApprovePreparation } from "@/server/application/approve-preparation";
import type { ApprovePush } from "@/server/application/approve-push";
import type { CancelWorkItem } from "@/server/application/cancel-work-item";
import type { DeleteProduct } from "@/server/application/delete-product";
import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { GetFactory } from "@/server/application/get-factory";
import type { GetMetrics } from "@/server/application/get-metrics";
import type {
  GetProduct,
  ProductDetail,
} from "@/server/application/get-product";
import type {
  GetWorkItem,
  WorkItemDetail,
} from "@/server/application/get-work-item";
import type { HoldWorkItem } from "@/server/application/hold-work-item";
import type { ListCiFiles } from "@/server/application/list-ci-files";
import type { ListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import type { ListProducts } from "@/server/application/list-products";
import type { ListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import type { ListRepositorySetups } from "@/server/application/list-repository-setups";
import type { ListedRun, ListRuns } from "@/server/application/list-runs";
import type {
  ListedWorkItem,
  ListWorkItems,
} from "@/server/application/list-work-items";
import type { MoveWorkItem } from "@/server/application/move-work-item";
import type { PauseWorkItem } from "@/server/application/pause-work-item";
import { autoResumeAtMs } from "@/server/application/paused-runs";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { CachedCandidates } from "@/server/application/ports/repository-candidate-cache";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  PreparationAction,
  PreparationActionResult,
} from "@/server/application/preparation-action";
import type { ReadCiFile } from "@/server/application/read-ci-file";
import type { RecheckCiExposure } from "@/server/application/recheck-ci-exposure";
import type { RecheckRepository } from "@/server/application/recheck-repository";
import type { RecordCloseReason } from "@/server/application/record-close-reason";
import type { ReleaseWorkItem } from "@/server/application/release-work-item";
import type { RemoveRepository } from "@/server/application/remove-repository";
import type { RenameProduct } from "@/server/application/rename-product";
import type { RequestDraft } from "@/server/application/request-draft";
import type { RestoreProduct } from "@/server/application/restore-product";
import type { RestoreRepository } from "@/server/application/restore-repository";
import type { RestoreWorkItem } from "@/server/application/restore-work-item";
import type { ResumeWorkItem } from "@/server/application/resume-work-item";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { UncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { UpdateFactorySettings } from "@/server/application/update-factory-settings";
import type { UpdateWorkItem } from "@/server/application/update-work-item";
import {
  CI_ACCEPTANCE_CHOICES,
  type CiExposureView,
} from "@/server/domain/ci-exposure";
import { COMMAND_PATTERN } from "@/server/domain/command-rules";
import {
  CHECK_NAME_PATTERN,
  CONFIG_LIMITS,
  NO_CONTROL_PATTERN,
} from "@/server/domain/config-draft";
import {
  EXTENSION_RECORD_KINDS,
  EXTENSION_STAGES,
  type MergedExtensions,
} from "@/server/domain/extension";
import type { ProductFieldError } from "@/server/domain/product";
import type { RepositoryFieldError } from "@/server/domain/repository";
import { isFullName } from "@/server/domain/repository-name";
import { shownDraft } from "@/server/domain/repository-preparation";
import { CLOSE_REASONS } from "@/server/domain/run";
import { approvalOf } from "@/server/domain/setup-run";
import type { FieldError } from "@/server/domain/validation";
import { type ConflictReason } from "@/server/presentation/conflict-reasons";
import {
  JST_DAY_PATTERN,
  jstPeriod,
  parseJstDay,
} from "@/server/presentation/jst-date";
import { requestGuard } from "@/server/presentation/request-guard";

/** API が呼ぶユースケース。`main.ts` が組み立てて渡す。 */
export type ApiUseCases = {
  readonly addWorkItem: AddWorkItem;
  readonly listWorkItems: ListWorkItems;
  readonly listFinishedWorkItems: ListFinishedWorkItems;
  readonly getWorkItem: GetWorkItem;
  readonly updateWorkItem: UpdateWorkItem;
  readonly deleteWorkItem: DeleteWorkItem;
  readonly restoreWorkItem: RestoreWorkItem;
  readonly moveWorkItem: MoveWorkItem;
  readonly addProduct: AddProduct;
  readonly listProducts: ListProducts;
  readonly listRepositorySetups: ListRepositorySetups;
  readonly getProduct: GetProduct;
  readonly renameProduct: RenameProduct;
  readonly deleteProduct: DeleteProduct;
  readonly restoreProduct: RestoreProduct;
  readonly addRepository: AddRepository;
  readonly removeRepository: RemoveRepository;
  readonly restoreRepository: RestoreRepository;
  readonly recheckCiExposure: RecheckCiExposure;
  readonly recheckRepository: RecheckRepository;
  readonly acceptCiExposure: AcceptCiExposure;
  readonly redraftPreparation: PreparationAction;
  readonly requestDraft: RequestDraft;
  readonly dismissPreparation: PreparationAction;
  readonly approvePreparation: ApprovePreparation;
  readonly cancelVerification: PreparationAction;
  readonly listRepositoryCandidates: ListRepositoryCandidates;
  readonly getFactory: GetFactory;
  readonly getMetrics: GetMetrics;
  readonly updateFactorySettings: UpdateFactorySettings;
  readonly listRuns: ListRuns;
  readonly retryWorkItem: RetryWorkItem;
  readonly pauseWorkItem: PauseWorkItem;
  readonly holdWorkItem: HoldWorkItem;
  readonly releaseWorkItem: ReleaseWorkItem;
  readonly resumeWorkItem: ResumeWorkItem;
  readonly cancelWorkItem: CancelWorkItem;
  readonly uncancelWorkItem: UncancelWorkItem;
  readonly listCiFiles: ListCiFiles;
  readonly readCiFile: ReadCiFile;
  readonly approvePush: ApprovePush;
  readonly approveDraft: ApproveDraft;
  readonly recordCloseReason: RecordCloseReason;
};

// zod が見つけた形の違い。どの欄の決まりにも当たらないので、どの経路でも同じ形にする。
type InvalidType = { readonly field: string; readonly code: "invalid_type" };

// 400 の本文の1件。業務の決まりのエラーに、形の違いを足したもの。
// 経路ごとに決まりのエラーの型を分ける。クライアントが、届かないコードの分岐を書かずに済むようにするため。
type ApiFieldError = FieldError | InvalidType;
type ApiProductFieldError = ProductFieldError | InvalidType;
type ApiRepositoryFieldError = RepositoryFieldError | InvalidType;
// 承認の本文の400。画面が、欄の下に誤りの中身を言い分けられるよう、何が違うかを種類で返す。
// `required` は空(空白だけを含む)、`invalid_*` は使えない文字、`too_long` と `too_many` は上限(`max`)を超えたこと、
// `too_few` は下限(`min`)に足りないこと、`duplicate_name` は検証の名前が重なったことである。
// `not_in_draft` は、案が持たない `CLAUDE.md` を足すと送ったこと(欄は `claudeMd`)である。
// 種類ごとに別の型にする。画面が、種類で絞り込んで値を読めるようにするため。
type ApprovalCodeError<C extends string> = C extends string
  ? { readonly field: string; readonly code: C }
  : never;
type ApprovalFieldError =
  | InvalidType
  | ApprovalCodeError<
      | "required"
      | "invalid_command"
      | "invalid_path"
      | "invalid_name"
      | "duplicate_name"
      | "not_in_draft"
    >
  | (ApprovalCodeError<"too_long" | "too_many"> & { readonly max: number })
  | (ApprovalCodeError<"too_few"> & { readonly min: number });

const NOT_FOUND = { error: "Not Found" } as const;

// 並べ替えで直前に置く項目がないか消してあるときと、今の状態ではできない操作(やり直す、一時停止、再開など)のとき。画面が古くなっていることを表す。
// `reason` は、ユースケースが返した理由の名前である。MCP の入口の失敗(`reason`)と同じ名前を返し、CLI が文を選ぶのに使う。
// 理由の名前は `CONFLICT_REASONS` に決めてある。型は、名前の和集合に広げる。操作ごとの理由の型を残すと、CLI が操作を値で選んで呼ぶ経路(`act`)で、応答の型が合わなくなるため。
function conflict(reason: ConflictReason) {
  return { error: "Conflict", reason } as const;
}

// 使う項目があってリポジトリを外さないときの答え。`code` を文字列の型に広げないため、`as const` にする。
const REPOSITORY_IN_USE = { code: "in_use" } as const;

// 例外のメッセージ、SQL、入力の中身は含めない。
const INTERNAL_SERVER_ERROR = { error: "Internal Server Error" } as const;

// 1つのファイルの中身が、返す上限を超えたとき。
const CONTENT_TOO_LARGE = { error: "Content Too Large" } as const;

// 標準の状態の文言にない状態に付ける本文。
const FALLBACK_MESSAGE = "Request Failed";

// 作業項目、プロダクト、リポジトリの ID は、どれも UUID である。MCP の入口も、ツールの入力に使う。
export const entityId = z.uuid();

// 形だけを見る。文字数などの決まりは domain が見る。
// プロダクトは、省くと未定(null)にする。生きているかは domain が見る。
// リポジトリは正式な表記(owner/name)で送り、省くと選ばない(null)にする。プロダクトにあるかは domain が見る。
const addWorkItemBody = z.object({
  title: z.string(),
  kind: z.string(),
  description: z.string().default(""),
  productId: entityId.nullable().default(null),
  repository: z.string().nullable().default(null),
});

// API の追加の本文。`addWorkItemBody` に、画面以外の入口(CLI)が使う2つを足す。MCP の入口は、この定義を使わず、ツールの入力を自分で決める。
// `source` は入口の名乗りで、`cli` だけを受ける。省くと画面(`ui`)にする。`mcp` は名乗れない。
// 名乗りは自己申告で、検査しない。HTTP の API には、呼んだものを見分ける手段がないため(docs/guide/safety.md)。
// `hold` を真にすると、保留で作る。作ってから保留にする間に、自動の着手が始めないようにするため。省くと待機中にする。
const addWorkItemApiBody = addWorkItemBody.extend({
  source: z.literal("cli").optional(),
  hold: z.boolean().optional(),
});

// 送った項目だけを変える。省いた項目は変えない。プロダクトの null は「未定にする」で、省くのとは違う。
// リポジトリの null は「選ばない」で、省くと今の値を残す。ただし、省いてプロダクトを変えると外れる(domain が決める)。
// 追加の定義と分けるのは、追加は説明を省くと空文字にするため。共有すると、説明が黙って消える。
export const updateWorkItemBody = z
  .object({
    title: z.string().optional(),
    kind: z.string().optional(),
    description: z.string().optional(),
    productId: entityId.nullable().optional(),
    repository: z.string().nullable().optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.kind !== undefined ||
      body.description !== undefined ||
      body.productId !== undefined ||
      body.repository !== undefined,
    // 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
    // 文は MCP の入口が、そのまま誤りとして返す。
    {
      path: [],
      message:
        "at least one of title, kind, description, productId, repository is required",
    },
  );

const idPath = z.object({ id: entityId });

const runPath = z.object({ id: entityId, runId: entityId });

// 画面が見せたコミット。SHA-1 か SHA-256 の16進だけを受ける。
const commitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// 中身を読むファイルと、画面が見せたコミット。
const ciFileQuery = z.object({ path: z.string().min(1), head: commitSha });

// 「承認して進める」の本文。画面が見せたコミットを送る。余計な項目を持つ本文は断る。
const pushApprovalBody = z.strictObject({ head: commitSha });

// 実行の値を変える本文。今変えられるのは、PR を閉じた理由だけである。値は domain の一覧から作る。余計な項目を持つ本文は断る。
const runChangeBody = z.strictObject({ closeReason: z.enum(CLOSE_REASONS) });

// 終わった項目の一覧の問い合わせ。件数は、画面が「さらに表示」で増やした数を、そのまま送る。
// 上限を置き、一度に読む行の数を抑える。
export const finishedWorkItemsQuery = z.object({
  limit: z.coerce.number().int().positive().max(1000).default(50),
  productId: entityId.optional(),
});

// 期間の数字の問い合わせの日付。JST の `YYYY-MM-DD` で、暦にない日付は断る。文字列のまま持つ。
// 送る側(`afkctl` の型)が、送る値と同じ文字列の型で読めるようにするため。期間にするのは `jstPeriod` である。
// MCP の入口も、ツールの入力に使う。
export const jstDay = z
  .string()
  .regex(JST_DAY_PATTERN, { abort: true })
  .refine((text) => parseJstDay(text) !== undefined);

// 期間の数字の問い合わせ。どちらの日付も省ける。始まりが終わりより後なら、終わりの欄の誤りにする。MCP の入口も、ツールの入力に使う。
// 形が合う日付は、文字列のまま日の順に比べられる。
export const metricsQuery = z
  .object({ since: jstDay.optional(), until: jstDay.optional() })
  .refine(
    (query) =>
      query.since === undefined ||
      query.until === undefined ||
      query.since <= query.until,
    { path: ["until"] },
  );

const repositoryPath = z.object({ id: entityId, repositoryId: entityId });

// 外す要求の本文。待機中か失敗の項目が使うことを、利用者が確かめたかを送る。本文がなければ、確かめていないものとする。
const removeRepositoryBody = z.object({
  confirmed: z.boolean().default(false),
});

// 中身を使わない POST の本文。元に戻す、やり直す、一時停止、再開などで共有する。
// requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを受け取る。
const emptyBody = z.object({});

// 形だけを見る。文字数などの決まりは domain が見る。追加と名前の変更で共有する。
const productNameBody = z.object({ name: z.string() });

// GitHub のノードの ID の形。gh の引数に渡すので、英数字と `_`、`-`、`=`、`+`、`/` だけを受ける。
const githubNodeId = z.string().regex(/^[A-Za-z0-9_=+/-]{1,200}$/);

// 候補の一覧から選んだリポジトリの ID。サーバーは、この ID で GitHub に確かめ直してから登録する。
const addRepositoryBody = z.object({ githubId: githubNodeId });

// 「元に戻す」で登録し直すリポジトリ。ふだんは ID を送る。ID を持たない行を外したときだけ、正式な名前を送る。
// 登録とは別の経路にする。外したものを戻す操作を、API を読むだけで見分けられるようにするため。
// 両方の鍵を持つ本文は断る。どちらで引くかを、サーバーが勝手に選ばないため。
const restoreRepositoryBody = z.union([
  z.strictObject({ githubId: githubNodeId }),
  z.strictObject({ fullName: z.string().refine(isFullName) }),
]);

// 登録と元に戻すの本文の形の違い。本文のキーは `githubId` か `fullName` だが、エラーの欄は `repository` に揃える。
// 画面のリポジトリの欄は1つで、形の誤りも決まりの誤りも、同じ欄のエラーとして扱うため。
const REPOSITORY_INVALID_TYPE: InvalidType = {
  field: "repository",
  code: "invalid_type",
};

// 候補の一覧の問い合わせ。`refresh=1` なら、覚えた一覧を使わずに読み直す。
const repositoryCandidatesQuery = z.object({
  refresh: z.literal("1").optional(),
});

// 受け入れる CI の結果と、選んだ進め方。画面が見せた、見つかったものの鍵(`findingsKey`)を、そのまま送り返す。
// 調べた時刻は送らない。定期的に確かめ直されて、中身が同じでも時刻だけが替わるため。
// 余計な項目を持つ本文は断る。
const ciAcceptanceBody = z.strictObject({
  findingsKey: z.string(),
  choice: z.enum(CI_ACCEPTANCE_CHOICES),
});

// リポジトリの準備の操作の本文。画面が見せた試みと版を送る。見せた案と違うものを、作り直させたり、やめさせたりしないため。
const preparationActionBody = z.strictObject({
  preparationId: entityId,
  version: z.number().int().min(0),
});

// 承認する設定の形。案の形(`config-draft-format.ts`)と同じ上限を掛け、シェルの記号の決まりだけを掛けない。
// 人が直したコマンドは、記号を含んでよいため。
const approvedCommand = z
  .string()
  .max(CONFIG_LIMITS.commandLength)
  .regex(COMMAND_PATTERN);
const approvedPath = z
  .string()
  .max(CONFIG_LIMITS.pathLength)
  .regex(NO_CONTROL_PATTERN);
// 承認する、準備のコマンドと検証。リポジトリの準備の承認と、初期設定の実行の承認が、同じ決まりを使う。
const approvedSetup = z.array(approvedCommand).max(CONFIG_LIMITS.setupCommands);
const approvedChecks = z
  .array(
    z.strictObject({
      name: z
        .string()
        .max(CONFIG_LIMITS.checkNameLength)
        .regex(CHECK_NAME_PATTERN),
      run: approvedCommand,
    }),
  )
  .min(1)
  .max(CONFIG_LIMITS.checks)
  // 重なった名前は、2つ目以降の名前の欄の誤りにする。
  .superRefine((checks, context) => {
    const seen = new Set<string>();
    checks.forEach((check, index) => {
      if (seen.has(check.name)) {
        context.addIssue({
          code: "custom",
          path: [index, "name"],
          message: "duplicate_name",
        });
      }
      seen.add(check.name);
    });
  });
const approvedConfig = z.strictObject({
  setup: approvedSetup,
  checks: approvedChecks,
  prTemplate: approvedPath.nullable(),
  protectedPaths: z.array(approvedPath).max(CONFIG_LIMITS.protectedPaths),
});
const preparationApprovalBody = z.strictObject({
  preparationId: entityId,
  version: z.number().int().min(0),
  config: approvedConfig,
  // 案の `CLAUDE.md` を足すか。案が持たないのに真を送れば、ユースケースが断る。
  claudeMd: z.boolean(),
});

// 形の決まり(`regex`)に合わない欄の誤りの種類。欄の場所で、コマンド、パス、検証の名前を見分ける。
// `root` は、`setup` と `checks` が、本文の中のどの階層にあるか。準備の承認は `config` の下(1)、初期設定の承認は本文の直下(0)である。
function formatCode(
  path: readonly PropertyKey[],
  root: number,
): "invalid_command" | "invalid_path" | "invalid_name" {
  const list = path[root];
  const part = path[root + 2];
  if (list === "checks")
    return part === "name" ? "invalid_name" : "invalid_command";
  return list === "setup" ? "invalid_command" : "invalid_path";
}

// `issue.input` は、`reportInput` を付けて読んだときだけ入る。
function toApprovalError(
  issue: z.core.$ZodIssue,
  root: number,
): ApprovalFieldError {
  const field = issue.path.join(".");
  switch (issue.code) {
    case "custom":
      return { field, code: "duplicate_name" };
    case "too_big": {
      const max = Number(issue.maximum);
      return issue.origin === "array"
        ? { field, code: "too_many", max }
        : { field, code: "too_long", max };
    }
    case "too_small":
      return { field, code: "too_few", min: Number(issue.minimum) };
    case "invalid_format": {
      // 空と、空白だけの値は、決まりの文字でなく、入れていないことを伝える。
      return typeof issue.input === "string" && issue.input.trim() === ""
        ? { field, code: "required" }
        : { field, code: formatCode(issue.path, root) };
    }
    default:
      return { field, code: "invalid_type" };
  }
}

// 初期設定の実行の承認の本文。画面が見せた案の版と、承認するコマンドと、案の `CLAUDE.md` を足すかを送る。
// `prTemplate` と `protectedPaths` は、案のまま使うので送らない。余計な項目を持つ本文は断る。
const draftApprovalBody = z.strictObject({
  version: z.number().int().min(0),
  setup: approvedSetup,
  checks: approvedChecks,
  // 案の `CLAUDE.md` を足すか。案が持たないのに真を送れば、ユースケースが断る。
  claudeMd: z.boolean(),
});

// 承認の本文の形を見る。形が違えば、欄ごとの誤りを並べて 400 を返す。
// `root` は、`setup` と `checks` が本文のどの階層にあるか(`formatCode`)。
function approvalValidator<T extends z.ZodType>(schema: T, root: number) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value, { reportInput: true });
    if (!parsed.success) {
      return c.json(
        {
          errors: parsed.error.issues.map((issue) =>
            toApprovalError(issue, root),
          ),
        },
        400,
      );
    }
    return parsed.data;
  });
}

// 形だけを見る。範囲などの決まりは domain が見る。送った項目だけを変え、省いた項目は変えない。
// 数の項目は、型も domain に任せる(数でなければ invalid_value)。ここで数でないものを断ると、
// ほかの項目の範囲の誤りが返らず、画面が1回の保存で誤りをすべて出せないため。
// 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
const factorySettingsBody = z
  .object({
    autoRun: z.boolean().optional(),
    keepAwake: z.boolean().optional(),
    timeLimitMinutes: z.unknown().optional(),
    budgetUsd: z.unknown().optional(),
    readOnlyTimeLimitMinutes: z.unknown().optional(),
    readOnlyBudgetUsd: z.unknown().optional(),
    usageThresholdPercent: z.unknown().optional(),
    reviewBacklogLimit: z.unknown().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    path: [],
  });

// 実行の拡張の記録。DB には JSON の文字列で持つので、読み戻して形を確かめてから返す。
// 種類と段の値は、domain の一覧から作る。値が増えても、ここを直さずに読める。
// 型は domain の記録に結ぶ。項目の名前や型が変わったら、ここが型検査で落ちる。値の増減は、型だけでは見つからない。
const extensionRecordSchema: z.ZodType<MergedExtensions["record"]> = z.array(
  z.object({
    kind: z.enum(EXTENSION_RECORD_KINDS),
    name: z.string(),
    stage: z.enum(EXTENSION_STAGES),
    sha: z.string().nullable(),
  }),
);

// 並べ替えの本文。`afterId` は直前に来る項目の ID で、先頭へ動かすときは null を送る。キーは省けない。
// 自分自身の直後へは動かせないので、パスの ID と同じ値も、形の違いとして 400 にする。
// 400 の判定は、ここだけに置く。
export function moveWorkItemBody(id: string) {
  return z
    .object({ afterId: entityId.nullable() })
    .refine((body) => body.afterId !== id, { path: ["afterId"] });
}

// 問い合わせの形を見る。形が違えば、違った項目ごとに `invalid_type` を並べて 400 を返す。
function queryParams<T extends z.ZodType>(schema: T) {
  return validator("query", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

// パスの ID の形を、本文より先に見る。UUID の形でなければ、本文も DB も見ずに 404 を返す。
function pathParams<T extends z.ZodType>(schema: T) {
  return validator("param", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) return c.json(NOT_FOUND, 404);
    return parsed.data;
  });
}

export function toInvalidTypes(error: z.ZodError): InvalidType[] {
  return error.issues.map((issue) => ({
    field: issue.path.join("."),
    code: "invalid_type",
  }));
}

// JSON の本文の形を見る。形が違えば、`toErrors` が作ったエラーを並べて 400 を返す。
// 既定では、違った欄ごとに `invalid_type` を並べる。
function jsonBody<T extends z.ZodType>(
  schema: T,
  toErrors: (error: z.ZodError) => InvalidType[] = toInvalidTypes,
) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return c.json({ errors: toErrors(parsed.error) }, 400);
    }
    return parsed.data;
  });
}

// プロダクトは、効いている値を `productId` の名前で返す。生の値は返さない。消したプロダクトを未定として見せるため。
// 名前は返さない。画面が、ルートの loader が読むプロダクトの一覧から ID で引く。
// 選んだリポジトリの生の値は返さない。実際に使うリポジトリを `repository` の名前で返す(決まらなければ null。終わった項目は、決める読みをしないので、欄ごと返さない)。
// 着手できない理由の行き先(設定の画面のリポジトリの行)を決めるのに使う。
// リポジトリの準備の状況(`preparation`)は、着手できない理由が `missing_config` のときだけで、小さな値にする。
// 実行は、一覧の行に出す要約だけを返す。全体は `/api/work-items/:id/runs` が返す。
export function toSummaryResponse(item: ListedWorkItem) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    source: item.source,
    status: item.status,
    productId: item.effectiveProductId,
    createdAt: item.createdAt.toISOString(),
    finishedAt: toIsoOrNull(item.finishedAt),
    run:
      item.run === null
        ? null
        : {
            phase: item.run.phase,
            fixCount: item.run.fixCount,
            result: item.run.result,
            failureKind: item.run.failureKind,
            startedAt: item.run.startedAt.toISOString(),
            prNumber: item.run.prNumber,
            prUrl: item.run.prUrl,
            pauseReason: item.run.pauseReason,
            // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
            resumeRequested: item.run.resumeRequestedAt !== null,
            // 一時停止した行に、止まるまでに動いていた時間を出すため。
            activeMs: item.run.activeMs,
            pausedMs: item.run.pausedMs,
            resumesAt: resumesAtOf(item.run),
          },
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    preparation: item.preparation,
  };
}

// リポジトリは、実際に使う値を `repository` の名前で返す。選んだ生の値は返さない。
// 外したリポジトリを選んだままの項目を、決まらない値(null)として見せるため。
export function toDetailResponse(item: WorkItemDetail) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    description: item.description,
    source: item.source,
    status: item.status,
    productId: item.effectiveProductId,
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    preparation: item.preparation,
    configIssues: item.configIssues,
    canceledMidRun: item.canceledMidRun,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

// 時刻は ISO の文字列にする。分からない時刻は null のまま返す。
export function toIsoOrNull(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

// 利用の上限で止めた実行が、再開してよくなる時刻。解除の時刻が知らされていなければ、止めた時刻から決めた値になる。
export function resumesAtOf(run: Run): string | null {
  const ms = autoResumeAtMs(run);
  return ms === null ? null : new Date(ms).toISOString();
}

export function toFactoryResponse(factory: Awaited<ReturnType<GetFactory>>) {
  const { settings, login, usage } = factory;
  return {
    settings: {
      autoRun: settings.autoRun,
      keepAwake: settings.keepAwake,
      timeLimitMinutes: settings.timeLimitMinutes,
      budgetUsd: settings.budgetUsd,
      readOnlyTimeLimitMinutes: settings.readOnlyTimeLimitMinutes,
      readOnlyBudgetUsd: settings.readOnlyBudgetUsd,
      usageThresholdPercent: settings.usageThresholdPercent,
      reviewBacklogLimit: settings.reviewBacklogLimit,
    },
    login: {
      loggedIn: login.loggedIn,
      expiresAt: toIsoOrNull(login.expiresAt),
      command: login.command,
    },
    usage:
      usage === null
        ? null
        : {
            status: usage.status,
            resetsAt: toIsoOrNull(usage.resetsAt),
            fiveHourUtilization: usage.fiveHourUtilization,
            fiveHourResetsAt: toIsoOrNull(usage.fiveHourResetsAt),
          },
    running: factory.running,
    preparing: factory.preparing,
    idleReason: factory.idleReason,
    inReviewCount: factory.inReviewCount,
    preparationsInReview: factory.preparationsInReview,
    pausedCount: factory.pausedCount,
    configsUnread: factory.configsUnread,
    usageLimitEndsAt:
      factory.usageLimitEndsAtMs === null
        ? null
        : new Date(factory.usageLimitEndsAtMs).toISOString(),
    fixLimit: factory.fixLimit,
    blocked: factory.blocked,
    attention: factory.attention,
  };
}

// 拡張の記録は、JSON の文字列ではなく、読み戻した値で返す。画面が読み直さずに使えるようにするため。
// 作業項目の ID は、パスで指したものなので返さない。
export function toRunResponse(run: ListedRun) {
  return {
    id: run.id,
    attempt: run.attempt,
    repository: run.repository,
    branch: run.branch,
    startSha: run.startSha,
    phase: run.phase,
    fixCount: run.fixCount,
    result: run.result,
    failureKind: run.failureKind,
    failureDetail: run.failureDetail,
    failedCheck: run.failedCheck,
    startedAt: run.startedAt.toISOString(),
    finishedAt: toIsoOrNull(run.finishedAt),
    activeMs: run.activeMs,
    costUsd: run.costUsd,
    sessionId: run.sessionId,
    prNumber: run.prNumber,
    prUrl: run.prUrl,
    pauseReason: run.pauseReason,
    // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
    resumeRequested: run.resumeRequestedAt !== null,
    pausedMs: run.pausedMs,
    resumesAt: resumesAtOf(run),
    extensions:
      run.extensions === null
        ? null
        : extensionRecordSchema.parse(JSON.parse(run.extensions)),
    closeReason: run.closeReason,
    // 画面が、閉じた理由を選ぶ並びを置く回を決める。
    prClosed: run.prClosed,
    setup: toSetupResponse(run),
  };
}

// 初期設定の実行の、設定の案。案作りを終えるまでと、初期設定でない実行は null。
// 案に、承認した中身を重ねて、人に見せる形にする(`shownDraft`)。承認した中身は、前の版のものも重ねる。検証が通らずに戻ったときに、ダイアログが前の中身から開くため。
// `approved` は、今の版に承認があるか(`approvalOf`)。承認した後、再開するまでの間は真になる。
// MCP の入口には、エージェントが書いた文(案、理由、判断が要る点、`CLAUDE.md`、知らせの出力)を返さない。ここは画面の API だけである。
function toSetupResponse(run: ListedRun) {
  const { setupDraft, setupApproval } = run;
  if (setupDraft === null) return null;
  return {
    version: run.setupVersion,
    approved: approvalOf(run) !== null,
    draft: shownDraft(
      setupDraft,
      setupApproval?.config ?? null,
      setupApproval?.claudeMd ?? false,
    ),
    notice: run.setupNotice,
  };
}

export function toProductSummaryResponse(product: ProductListItem) {
  return {
    id: product.id,
    name: product.name,
    repositories: product.repositories,
  };
}

function toCandidateListResponse(list: CachedCandidates) {
  return {
    items: list.candidates.map((candidate) => ({
      githubId: candidate.githubId,
      fullName: candidate.fullName,
      isPrivate: candidate.isPrivate,
    })),
    fetchedAt: list.fetchedAt.toISOString(),
  };
}

function toCiResponse(ci: CiExposureView) {
  return {
    state: ci.state,
    findings: ci.findings,
    findingsKey: ci.findingsKey,
    checkedAt: toIsoOrNull(ci.checkedAt),
    acceptedAt: toIsoOrNull(ci.acceptedAt),
  };
}

// リポジトリの準備の操作(案を作る、作り直す、やめる、承認する、確かめの中止)の結果を、応答にする。どの操作も、結果の形も応答も同じ。
function respondPreparationAction(c: Context, result: PreparationActionResult) {
  if (result.ok) return c.body(null, 204);
  if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
  // 画面が見せた後に、試みか版が替わった。見ていない案を作り直させたり、やめさせたりしないため、今の状態とのぶつかりとして返す。
  return c.json(conflict(result.reason), 409);
}

function toProductResponse(product: ProductDetail) {
  return {
    id: product.id,
    name: product.name,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    repositories: product.repositories.map((repository) => ({
      id: repository.id,
      fullName: repository.fullName,
      githubId: repository.githubId,
      ci: toCiResponse(repository.ci),
      preparation: repository.preparation,
      blocker:
        repository.blocker?.kind === "access"
          ? {
              ...repository.blocker,
              checkedAt: repository.blocker.checkedAt.toISOString(),
            }
          : repository.blocker,
    })),
    workItemCount: product.workItemCount,
  };
}

/**
 * `/api` の下の Hono のアプリを作る。
 *
 * 先頭の middleware でリクエストを検査する。未知のパスは JSON の 404 を返す。
 * 400 以外の HTTPException は、その状態と、状態ごとに固定の文言の JSON を返す。
 * それ以外の予期しない例外は、中身を出さずに固定の JSON の 500 を返す。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `Bun.serve` の `/api` と `/api/*` から `fetch` を呼ぶアプリ。
 */
export function createApi(useCases: ApiUseCases) {
  const app = new Hono().basePath("/api");
  app.use(requestGuard);
  app.notFound((c) => c.json(NOT_FOUND, 404));
  app.onError((error, c) => {
    // このアプリで 400 の HTTPException を投げるのは、hono/validator だけである。
    // 本文を JSON として読めなかったときに投げる。
    if (error instanceof HTTPException && error.status === 400) {
      const errors: ApiFieldError[] = [{ field: "", code: "invalid_type" }];
      return c.json({ errors }, 400);
    }
    // 他の HTTPException は、例外の状態をそのまま返す。
    if (error instanceof HTTPException) {
      // 例外のメッセージは使わず、状態ごとに決まった標準の文言を返す。
      const message = STATUS_CODES[error.status] ?? FALLBACK_MESSAGE;
      return c.json({ error: message }, error.status);
    }
    console.error("Unexpected error in the API:", error);
    return c.json(INTERNAL_SERVER_ERROR, 500);
  });

  // RPC の型を後で取り出せるように、ルートは1つの式でつなげる。
  return app
    .get("/work-items", (c) => {
      const list = useCases.listWorkItems();
      return c.json(
        {
          items: list.items.map(toSummaryResponse),
          doneCount: list.doneCount,
          doneCountByProduct: Object.fromEntries(list.doneCountByProduct),
        },
        200,
      );
    })
    .get("/work-items/done", queryParams(finishedWorkItemsQuery), (c) => {
      // このルートは `/work-items/:id` より先に置く。後に置くと、`done` を ID として読み、404 を返すため。
      const { limit, productId } = c.req.valid("query");
      const page = useCases.listFinishedWorkItems({ limit, productId });
      return c.json(
        { items: page.items.map(toSummaryResponse), hasMore: page.hasMore },
        200,
      );
    })
    .get("/work-items/:id", pathParams(idPath), (c) => {
      const item = useCases.getWorkItem(c.req.valid("param").id);
      if (item === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toDetailResponse(item), 200);
    })
    .post("/work-items", jsonBody(addWorkItemApiBody), (c) => {
      const { source, hold, ...input } = c.req.valid("json");
      const result = useCases.addWorkItem(input, {
        source: source ?? "ui",
        ...(hold === true ? { status: "on_hold" as const } : {}),
      });
      if (!result.ok) {
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      }
      return c.json({ id: result.value.id }, 201);
    })
    .patch(
      "/work-items/:id",
      pathParams(idPath),
      jsonBody(updateWorkItemBody),
      (c) => {
        const { id } = c.req.valid("param");
        const result = useCases.updateWorkItem(id, c.req.valid("json"));
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
        const errors: readonly ApiFieldError[] = result.errors;
        return c.json({ errors }, 400);
      },
    )
    .delete("/work-items/:id", pathParams(idPath), (c) => {
      const result = useCases.deleteWorkItem(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/work-items/:id/restore",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.restoreWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/work-items/:id/move",
      pathParams(idPath),
      validator("json", (value, c) => {
        // pathParams が UUID の形を先に確かめているので、ここで読めないことはない。
        // hono の validator の中では、パスの ID の型が付かないため、ここで読み直す。
        const { id } = idPath.parse(c.req.param());
        const parsed = moveWorkItemBody(id).safeParse(value);
        if (!parsed.success) {
          return c.json({ errors: toInvalidTypes(parsed.error) }, 400);
        }
        return parsed.data;
      }),
      (c) => {
        const result = useCases.moveWorkItem(
          c.req.valid("param").id,
          c.req.valid("json").afterId,
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .get("/products", (c) =>
      c.json(
        { items: useCases.listProducts().map(toProductSummaryResponse) },
        200,
      ),
    )
    .get("/repository-setups", (c) => {
      // 追加のダイアログが、リポジトリに合う種別だけを選べるようにする読み取り。
      // 判断はサーバーの着手の決まりが持つので、ここは案内の材料だけを返す。
      return c.json({ items: useCases.listRepositorySetups() }, 200);
    })
    .post("/products", jsonBody(productNameBody), (c) => {
      const result = useCases.addProduct(c.req.valid("json"));
      if (result.ok) return c.json({ id: result.value.id }, 201);
      const errors: readonly ApiProductFieldError[] = result.errors;
      // 生きているプロダクトと名前がぶつかったときは、入力の誤りではなく、今の状態とのぶつかりとして返す。
      if (result.reason === "conflict") return c.json({ errors }, 409);
      return c.json({ errors }, 400);
    })
    .get("/products/:id", pathParams(idPath), (c) => {
      const product = useCases.getProduct(c.req.valid("param").id);
      if (product === undefined) return c.json(NOT_FOUND, 404);
      return c.json(toProductResponse(product), 200);
    })
    .patch(
      "/products/:id",
      pathParams(idPath),
      jsonBody(productNameBody),
      (c) => {
        const result = useCases.renameProduct(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiProductFieldError[] = result.errors;
        if (result.reason === "conflict") return c.json({ errors }, 409);
        return c.json({ errors }, 400);
      },
    )
    .delete("/products/:id", pathParams(idPath), (c) => {
      const result = useCases.deleteProduct(c.req.valid("param").id);
      if (result.ok) return c.body(null, 204);
      return c.json(NOT_FOUND, 404);
    })
    .post(
      "/products/:id/restore",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.restoreProduct(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiProductFieldError[] = result.errors;
        return c.json({ errors }, 409);
      },
    )
    .post(
      "/products/:id/repositories",
      pathParams(idPath),
      jsonBody(addRepositoryBody, () => [REPOSITORY_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.addRepository(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({ id: result.value.id }, 201);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiRepositoryFieldError[] = result.errors;
        // gh で問い合わせられないのは、入力の誤りではなく、手元の環境の問題なので、503 にする。本文の形は 400 と同じ。
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .delete(
      "/products/:id/repositories/:repositoryId",
      pathParams(repositoryPath),
      jsonBody(removeRepositoryBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = useCases.removeRepository(
          id,
          repositoryId,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        // 使う項目があって外さないのは、今の状態とのぶつかりなので 409 にする。画面は `code` で、断りか確かめかを見分ける。
        // 確かめを先に見る。`not_found | in_use` を1つの型で持つので、2つを順に除いても、件数のある型に絞れないため。
        if (result.reason === "confirm_required") {
          return c.json(
            {
              code: "confirm_required" as const,
              workItemCount: result.workItemCount,
            },
            409,
          );
        }
        if (result.reason === "in_use") return c.json(REPOSITORY_IN_USE, 409);
        return c.json(NOT_FOUND, 404);
      },
    )
    .post(
      "/products/:id/repositories/restore",
      pathParams(idPath),
      jsonBody(restoreRepositoryBody, () => [REPOSITORY_INVALID_TYPE]),
      async (c) => {
        const result = await useCases.restoreRepository(
          c.req.valid("param").id,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        const errors: readonly ApiRepositoryFieldError[] = result.errors;
        if (result.reason === "unavailable") return c.json({ errors }, 503);
        return c.json({ errors }, 400);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/ci-check",
      pathParams(repositoryPath),
      jsonBody(emptyBody),
      async (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = await useCases.recheckCiExposure(id, repositoryId);
        if (result.ok) return c.json(toCiResponse(result.value), 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // gh で問い合わせられないのは、手元の環境の問題なので、503 にする。画面は `code` で文を選ぶ(候補の一覧と同じ形)。
        return c.json({ code: result.failure }, 503);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/repository-check",
      pathParams(repositoryPath),
      jsonBody(emptyBody),
      async (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = await useCases.recheckRepository(id, repositoryId);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // CI の確かめ直しと同じく、gh で問い合わせられないのは手元の環境の問題なので、503 にして `code` で文を選ばせる。
        return c.json({ code: result.failure }, 503);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/ci-acceptance",
      pathParams(repositoryPath),
      jsonBody(ciAcceptanceBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const result = useCases.acceptCiExposure(
          id,
          repositoryId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json(toCiResponse(result.value), 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 画面が見せた後に、見つかったものが替わった。見ていない危険を受け入れさせないため、今の状態とのぶつかりとして返す。
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/preparation/redraft",
      pathParams(repositoryPath),
      jsonBody(preparationActionBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        return respondPreparationAction(
          c,
          useCases.redraftPreparation(id, repositoryId, c.req.valid("json")),
        );
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/preparation/draft",
      pathParams(repositoryPath),
      jsonBody(emptyBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        return respondPreparationAction(
          c,
          useCases.requestDraft(id, repositoryId),
        );
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/preparation/dismiss",
      pathParams(repositoryPath),
      jsonBody(preparationActionBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        return respondPreparationAction(
          c,
          useCases.dismissPreparation(id, repositoryId, c.req.valid("json")),
        );
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/preparation/approve",
      pathParams(repositoryPath),
      approvalValidator(preparationApprovalBody, 1),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        const { config, claudeMd, ...shown } = c.req.valid("json");
        const result = useCases.approvePreparation(
          id,
          repositoryId,
          shown,
          config,
          claudeMd,
        );
        if (!result.ok && result.reason === "no_claude_md") {
          const errors: ApprovalFieldError[] = [
            { field: "claudeMd", code: "not_in_draft" },
          ];
          return c.json({ errors }, 400);
        }
        return respondPreparationAction(c, result);
      },
    )
    .post(
      "/products/:id/repositories/:repositoryId/preparation/cancel",
      pathParams(repositoryPath),
      jsonBody(preparationActionBody),
      (c) => {
        const { id, repositoryId } = c.req.valid("param");
        return respondPreparationAction(
          c,
          useCases.cancelVerification(id, repositoryId, c.req.valid("json")),
        );
      },
    )
    .get(
      "/github/repositories",
      queryParams(repositoryCandidatesQuery),
      async (c) => {
        const result = await useCases.listRepositoryCandidates({
          refresh: c.req.valid("query").refresh === "1",
        });
        if (result.ok)
          return c.json(toCandidateListResponse(result.value), 200);
        // gh で問い合わせられないのは、手元の環境の問題なので、503 にする。画面は `code` で文を選ぶ。
        return c.json({ code: result.failure }, 503);
      },
    )
    .get("/factory", async (c) =>
      c.json(toFactoryResponse(await useCases.getFactory()), 200),
    )
    .get("/metrics", queryParams(metricsQuery), (c) => {
      const { since, until } = c.req.valid("query");
      return c.json(useCases.getMetrics(jstPeriod(since, until)), 200);
    })
    .patch("/factory/settings", jsonBody(factorySettingsBody), (c) => {
      const result = useCases.updateFactorySettings(c.req.valid("json"));
      if (result.ok) return c.body(null, 204);
      // 形の違いの 400 と同じ型にそろえ、クライアントが1つの型で読めるようにする。
      const errors: readonly ApiFieldError[] = result.errors;
      return c.json({ errors }, 400);
    })
    .get("/work-items/:id/runs", pathParams(idPath), (c) => {
      const runs = useCases.listRuns(c.req.valid("param").id);
      if (runs === undefined) return c.json(NOT_FOUND, 404);
      return c.json({ items: runs.map(toRunResponse) }, 200);
    })
    .post(
      "/work-items/:id/retry",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.retryWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/pause",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.pauseWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/hold",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.holdWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/release",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.releaseWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/resume",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.resumeWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/cancel",
      pathParams(idPath),
      jsonBody(emptyBody),
      (c) => {
        const result = useCases.cancelWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/uncancel",
      pathParams(idPath),
      jsonBody(emptyBody),
      async (c) => {
        const result = await useCases.uncancelWorkItem(c.req.valid("param").id);
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .get(
      "/work-items/:id/runs/:runId/ci-files",
      pathParams(runPath),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.listCiFiles(id, runId);
        if (result.ok) return c.json(result.value, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .get(
      "/work-items/:id/runs/:runId/ci-files/content",
      pathParams(runPath),
      queryParams(ciFileQuery),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.readCiFile(
          id,
          runId,
          c.req.valid("query"),
        );
        if (result.ok) return c.json(result.value, 200);
        switch (result.reason) {
          case "not_found":
            return c.json(NOT_FOUND, 404);
          case "conflict":
            return c.json(conflict(result.reason), 409);
          case "not_listed": {
            // 一覧にないパスと、ファイルでないパスは、問い合わせの誤りとして返す。
            const errors: InvalidType[] = [
              { field: "path", code: "invalid_type" },
            ];
            return c.json({ errors }, 400);
          }
          case "too_large":
            return c.json(CONTENT_TOO_LARGE, 413);
        }
      },
    )
    .post(
      "/work-items/:id/runs/:runId/push-approval",
      pathParams(runPath),
      jsonBody(pushApprovalBody),
      async (c) => {
        const { id, runId } = c.req.valid("param");
        const result = await useCases.approvePush(
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        return c.json(conflict(result.reason), 409);
      },
    )
    .post(
      "/work-items/:id/runs/:runId/draft-approval",
      pathParams(runPath),
      approvalValidator(draftApprovalBody, 0),
      (c) => {
        const { id, runId } = c.req.valid("param");
        const result = useCases.approveDraft(id, runId, c.req.valid("json"));
        if (result.ok) return c.json({}, 200);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        if (result.reason === "no_claude_md") {
          const errors: ApprovalFieldError[] = [
            { field: "claudeMd", code: "not_in_draft" },
          ];
          return c.json({ errors }, 400);
        }
        return c.json(conflict(result.reason), 409);
      },
    )
    .patch(
      "/work-items/:id/runs/:runId",
      pathParams(runPath),
      jsonBody(runChangeBody),
      (c) => {
        const { id, runId } = c.req.valid("param");
        const result = useCases.recordCloseReason(
          id,
          runId,
          c.req.valid("json"),
        );
        if (result.ok) return c.body(null, 204);
        if (result.reason === "not_found") return c.json(NOT_FOUND, 404);
        // 閉じた PR を持たない実行には書けない。今の状態とのぶつかりとして返す。
        return c.json(conflict(result.reason), 409);
      },
    );
}

/** Hono RPC の型。`client/features/<機能名>/api/` だけが `import type` で参照する。 */
export type AppType = ReturnType<typeof createApi>;
