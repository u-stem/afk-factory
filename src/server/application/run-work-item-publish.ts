import type { PrText } from "@/server/application/ports/pr-text";
import type { OpenPullRequest } from "@/server/application/ports/pull-request-host";
import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  type RunContext,
  RunFailure,
  RunPaused,
  setPhase,
  SHORT_SHA_LENGTH,
} from "@/server/application/run-work-item-context";
import { prTextPrompt } from "@/server/application/run-work-item-prompts";
import {
  committedShas,
  leftBranch,
  type Verified,
} from "@/server/application/run-work-item-verify";
import {
  ciLinkTargets,
  isCiFile,
  pushApproved,
  type TreeChange,
} from "@/server/domain/ci-files";
import {
  leakFoundDetail,
  prTextLeakDetail,
} from "@/server/domain/leak-findings";
import { type ReviewFlag, reviewFlags } from "@/server/domain/review-flags";

// リポジトリの標準の、PR のテンプレートの置き場。探す順に並べる。
// テンプレートが複数ある形(`PULL_REQUEST_TEMPLATE/`)は、`prTemplate` で指したときだけ使う。
const REPOSITORY_TEMPLATES = [
  ".github/pull_request_template.md",
  "pull_request_template.md",
  "docs/pull_request_template.md",
];

/**
 * エージェントに PR の題と本文を書かせ、ブランチを push して PR を作る。
 *
 * 本文の末尾には、ファクトリーの記録の折りたたみを1つだけ足す。
 * その前に、エージェントが閉じずに残したコメントと折りたたみを閉じる。記録が隠れないようにするため。
 * 本文を書かせる前に、着手のコミットの後から検証した HEAD までを、秘密の値の走査にかける。
 * 見つかれば `leak_found` に、走査できなければ `leak_scan_failed` にし、push も PR の作成もしない。
 * 書かせた題と本文も、PR を作る前に走査する。見つかったときと走査できないときの扱いは、コミットと同じ。
 * 走査の後、本文を書かせる前に、CI を確かめ直す。判断が要るか確かめられなければ、push せずに一時停止にする(`ci_exposure`)。
 * 差分が CI のファイルに触れ、止める側なら、人が承認したコミットでない限り、push せずに一時停止にする(`ci_files_changed`)。
 * 題と本文を書かせた後に、ブランチが検証の時から変わっていれば、push せずに失敗にする。
 * HEAD がブランチを離れていれば、`publish_failed` にする。ブランチの先頭が、検証したコミットとは言えないため。
 * push するのは、検証した HEAD のコミット。人の確認が要る変更の印も、そのコミットまでの変更から決める。
 * push の直前にも、ブランチの先頭がそのコミットのままかを確かめ、違えば `publish_failed` にする。
 * 作れたら、実行を成功にし、作業項目を確認待ちにする。
 * PR の作成の途中で止まった実行を再開したときは、ブランチの開いている PR を先に探し、あればそれを使う。
 * PR を作るときに、同じブランチの開いた PR が既にあれば、それを使う。
 * 使う PR の本文は、ファクトリーの記録を、今回検証したコミットの記録に書き換える。
 * 書き換えられなくても、実行は成功にし、作業項目を確認待ちにする。書き換えられなかったことは `failureDetail` に残す。
 * 記録より前の部分は変えない。記録より後に人が足した文は消える。
 *
 * @param context 検証を通った実行。
 * @param verified 検証の結果。直させた回数を折りたたみに書き、コミットをブランチの変化の確かめと push に使う。
 */
export async function publish(
  context: RunContext,
  verified: Verified,
): Promise<void> {
  const { deps, run } = context;
  // `context.run` は流れを始めた時の行。PR の作成の途中で止まった実行は、前の流れが PR を作り終えていることがある。
  // あれば、本文を書かせず、作り直さずに、その PR を使う。push はする。検証で直したコミットを送るため。
  // 記録は書き換える。人の確認が要る変更の印を、送ったコミットに合わせるため。
  // 使うのは、先頭が今回検証したコミットの PR だけ。先頭が違えば、新しく作ろうとし、作る側の確かめで見つける。
  const existing =
    run.phase === "publishing"
      ? await deps.pullRequests.findOpen(
          run.repository,
          run.branch,
          verified.head,
        )
      : undefined;
  context.stop.check();
  setPhase(context, "publishing");
  await scanForLeaks(context, verified.head);
  const changes = await deps.git.changesSince(
    context.worktree,
    context.sha,
    verified.head,
  );
  const ciPaths = await ciFilePaths(context, changes);
  await checkBeforePush(context, verified.head, ciPaths);
  const target: Target =
    existing === undefined
      ? await newTarget(context)
      : { kind: "existing", pullRequest: existing };
  // 道具を渡さずに書かせるが、念のため、検証したものと同じブランチだけを push する。
  const left = await leftBranch(context);
  if (left !== undefined) throw new RunFailure("publish_failed", left);
  if (
    (await committedShas(context)) !== verified.commits ||
    !(await deps.git.isClean(context.worktree))
  ) {
    throw new RunFailure(
      "checks_failed",
      "the branch changed after verification",
    );
  }
  const flags = reviewFlags(changes, context.config.protectedPaths, ciPaths);
  // 確かめてから push するまでの間に、エージェントの残したプロセスがブランチを動かしうる。
  // push は渡したコミットを送るので、検証していないコミットは送らない。ここでは、送るものとブランチが食い違うことを知らせる。
  const tip = await deps.git.branchHead(context.worktree, run.branch);
  if (tip !== verified.head) {
    const now = tip === undefined ? "now deleted" : `now at ${short(tip)}`;
    throw new RunFailure(
      "publish_failed",
      `the branch ${run.branch} is not at the verified commit ${short(verified.head)} (${now})`,
    );
  }
  // ここから PR を作り終えるまでは、一時停止と中止を受けない。PR を作った後に、作業項目を止めないため。
  context.stop.enterCritical();
  const pushed = await deps.pullRequests.push({
    fullName: run.repository,
    worktree: context.worktree,
    branch: run.branch,
    sha: verified.head,
  });
  if (!pushed.ok) throw new RunFailure("publish_failed", pushed.detail);
  const record = factoryRecord(context, verified.fixCount, flags);
  const created =
    target.kind === "existing"
      ? { ...target.pullRequest, reused: true }
      : await deps.pullRequests.create({
          fullName: run.repository,
          head: run.branch,
          sha: verified.head,
          base: target.base,
          title: target.text.title,
          body: [...closeOpenBlocks(target.text.body.trimEnd()), record].join(
            "\n\n",
          ),
        });
  if (!created.ok) throw new RunFailure("publish_failed", created.detail);
  // 前の流れが作った PR は、作るときに見つけたものも含めて、記録を書き換える。
  // 探しても読めなかった再開は、作る側の確かめで見つかるため。
  // 書き換えられなくても、PR はあるので、成功にして確認待ちで追い、そのことだけを残す。
  // 失敗にすると、開いた PR を追わなくなり、やり直しで2つ目の PR を作るため。
  const notes: string[] = [];
  if (created.reused) {
    const rewritten = await deps.pullRequests.rewriteBody({
      fullName: run.repository,
      number: created.number,
      rewrite: (body) => withRecord(body, record),
    });
    if (!rewritten.ok) {
      notes.push(`could not rewrite the factory record: ${rewritten.detail}`);
    }
  }
  const finishedAt = deps.clock.now();
  const succeeded: RunChanges = {
    result: "succeeded",
    prNumber: created.number,
    prUrl: created.url,
    finishedAt,
    ...(notes.length === 0 ? {} : { failureDetail: notes.join("\n\n") }),
  };
  // 実行と作業項目は、1つのトランザクションで移す。間で止まると、実行だけが終わり、作業項目が進行中のまま残るため。
  // PR はできているので、作業項目が先に動かされていても、実行は成功にし、そのことだけを残す。
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "in_review", {
      at: finishedAt,
      actor: "factory",
      reason: "pr_created",
      runId: run.id,
      run: succeeded,
    })
  ) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: [...notes, "work item moved before review"].join("\n\n"),
    });
  }
}

// 作る PR。前の流れが作った PR を使うか、新しく作るか。
type Target =
  | { readonly kind: "existing"; readonly pullRequest: OpenPullRequest }
  | { readonly kind: "new"; readonly text: PrText; readonly base: string };

// push するコミットを走査する。PR の本文を書かせる前に行い、見つかったときに書かせる費用を払わない。
// 除外は、エージェントが変えられないよう、走査の側が着手のコミットから読む。
// 一時停止と中止は、走査の間も受ける。止められた走査は失敗を返すので、先に止まったかを確かめる。
async function scanForLeaks(context: RunContext, head: string): Promise<void> {
  const { deps, run } = context;
  const result = await deps.leaks.scan({
    fullName: run.repository,
    from: context.sha,
    to: head,
    signal: context.stop.signal,
  });
  context.stop.check();
  if (result.kind === "found") {
    throw new RunFailure(
      "leak_found",
      leakFoundDetail(result.findings, SHORT_SHA_LENGTH),
    );
  }
  if (result.kind === "failed") {
    throw new RunFailure("leak_scan_failed", result.detail);
  }
}

// 差分のうち、CI のファイルのパス。リンクは、エージェントが変えられないよう、着手のコミットから読む。
async function ciFilePaths(
  context: RunContext,
  changes: readonly TreeChange[],
): Promise<readonly string[]> {
  const links = ciLinkTargets(
    await context.deps.git.listSymlinks(context.run.repository, context.sha),
  );
  context.stop.check();
  return changes
    .filter((change) => isCiFile(change, links))
    .map((change) => change.path);
}

// push の直前に、CI を確かめ直す。判断が要るか確かめられなければ、`ci_exposure` で止める。
// 止める側で、差分に CI のファイルがあれば、人が承認したコミットでない限り、`ci_files_changed` で止める。
// PR の文を書かせる前(`newTarget` より前)に行う。止めるときに、書かせる費用を払わないため。
// `enterCritical` より前なので、確かめの間も一時停止と中止を受ける。
async function checkBeforePush(
  context: RunContext,
  head: string,
  ciPaths: readonly string[],
): Promise<void> {
  const { deps, run } = context;
  const gate = await deps.checkBeforePush({
    workItemId: run.workItemId,
    repository: run.repository,
  });
  context.stop.check();
  if (gate.kind === "blocked") throw new RunPaused("ci_exposure", null);
  if (!gate.holdCiFiles || ciPaths.length === 0 || pushApproved(run, head)) {
    return;
  }
  throw new RunPaused("ci_files_changed", head);
}

// 向き先を先に読む。読めずに失敗する実行に、本文を書かせる費用を払わないため。
// 書かせた文は、PR を作る前に走査する。
async function newTarget(context: RunContext): Promise<Target> {
  const base = context.defaultBranch ?? (await readDefaultBranch(context));
  const text = await writeText(context);
  await scanPrText(context, text);
  return { kind: "new", base, text };
}

// エージェントが書いた題と本文を走査する。記録の折りたたみを足す前の文で、push の前に行う。
// `enterCritical` より前なので、走査の間も一時停止と中止を受ける。止められた走査は失敗を返すので、先に止まったかを確かめる。
async function scanPrText(context: RunContext, text: PrText): Promise<void> {
  const result = await context.deps.leaks.scanText({
    title: text.title,
    body: text.body,
    signal: context.stop.signal,
  });
  context.stop.check();
  if (result.kind === "found") {
    throw new RunFailure("leak_found", prTextLeakDetail(result.findings));
  }
  if (result.kind === "failed") {
    throw new RunFailure("leak_scan_failed", result.detail);
  }
}

// エージェントに PR のタイトルと本文を書かせる。形に沿った結果がなくても、PR は作る。エージェントの作業を無駄にしないため。
async function writeText(context: RunContext): Promise<PrText> {
  const outcome = await context.session.answer(
    prTextPrompt(await findTemplate(context), () =>
      context.deps.ids.generate(),
    ),
    context.deps.prText.jsonSchema,
  );
  return (
    context.deps.prText.parse(outcome.structuredOutput) ?? {
      title: context.item.title,
      body: outcome.resultText,
    }
  );
}

// `default_branch` を足す前に準備した実行は、PR の向き先を知らない。PR を作るのにネットワークを使うので、ここで複製を最新にして読む。
async function readDefaultBranch(context: RunContext): Promise<string> {
  const synced = await context.deps.git.sync(context.run.repository);
  context.stop.check();
  if (!synced.ok) throw new RunFailure("publish_failed", synced.detail);
  return synced.defaultBranch;
}

// テンプレートは、狭い段から探す。リポジトリのものは、エージェントが変えられないよう着手のコミットから読む。
async function findTemplate(context: RunContext): Promise<string> {
  const { prTemplate } = context.config;
  const paths =
    prTemplate === null
      ? REPOSITORY_TEMPLATES
      : [prTemplate, ...REPOSITORY_TEMPLATES];
  for (const path of paths) {
    const text = await context.deps.git.readFile(
      context.run.repository,
      context.sha,
      path,
    );
    if (text !== undefined) return text;
  }
  return context.deps.factoryPrTemplate;
}

// 本文の末尾の、ファクトリーの記録の折りたたみの見出し。記録を書き換えるときは、この始まりで本文を切る。
const RECORD_SUMMARY = "ファクトリーの記録";
const RECORD_START = `<details>\n\n<summary>${RECORD_SUMMARY}`;

// 前の流れが作った PR の本文の、ファクトリーの記録を置き換える。記録は本文の最後にあるので、最後に現れた始まりで切る。
// 人が記録を消していれば、本文の後に足す。記録より後に人が足した文は残さない。
function withRecord(body: string, record: string): string {
  // GitHub の画面で直した本文は、改行が CRLF になる。
  const normalized = body.replaceAll("\r\n", "\n");
  const start = normalized.lastIndexOf(RECORD_START);
  const above = start === -1 ? normalized : normalized.slice(0, start);
  return [...closeOpenBlocks(above.trimEnd()), record].join("\n\n");
}

const COMMENT_START = "<!--";
const COMMENT_END = "-->";

// 本文と、閉じずに残ったコメントと `<details>` を閉じるタグを、並べて返す。
// コメントの中の `<details>` は数えない。開いたコメントは、その後のすべてを隠すので、先に閉じる。
// コードブロックの中の `<!--` も数えるので、そこでは閉じるタグが、文として見えることがある。隠れるよりよいので受け入れる。
function closeOpenBlocks(body: string): string[] {
  let visible = "";
  let rest = body;
  let commentOpen = false;
  for (;;) {
    const start = rest.indexOf(COMMENT_START);
    if (start === -1) {
      visible += rest;
      break;
    }
    visible += rest.slice(0, start);
    const end = rest.indexOf(COMMENT_END, start + COMMENT_START.length);
    if (end === -1) {
      commentOpen = true;
      break;
    }
    rest = rest.slice(end + COMMENT_END.length);
  }
  const unclosed =
    (visible.match(/<details\b/gi)?.length ?? 0) -
    (visible.match(/<\/details\s*>/gi)?.length ?? 0);
  return [
    body,
    ...(commentOpen ? [COMMENT_END] : []),
    ...Array.from({ length: Math.max(0, unclosed) }, () => "</details>"),
  ];
}

// 本文の末尾の折りたたみ。人の確認が要る変更があれば、閉じたままでも見えるよう、見出しにも印を出す。
// リポジトリとエージェントから来た名前とパスは、コードとして書く。
// `@org/team` のような名前で人に通知が飛ばず、HTML としても読まれないため。
function factoryRecord(
  context: RunContext,
  fixCount: number,
  flags: readonly ReviewFlag[],
): string {
  const summary =
    flags.length === 0
      ? RECORD_SUMMARY
      : `${RECORD_SUMMARY}（人の確認が要る変更あり）`;
  return [
    "<details>",
    `<summary>${summary}</summary>`,
    "#### 人の確認が要る変更",
    bullets(
      flags.length === 0
        ? ["なし"]
        : flags.map(
            (flag) => `${flag.reason}: ${flag.paths.map(code).join(", ")}`,
          ),
    ),
    "#### 検証",
    bullets([
      `直した回数: ${fixCount}`,
      ...context.config.checks.map((check) => `${code(check.name)}: 通った`),
    ]),
    "#### 拡張",
    bullets(
      context.record.map((entry) => {
        const origin =
          entry.sha === null
            ? entry.stage
            : `${entry.stage} ${short(entry.sha)}`;
        return `${entry.kind}: ${code(entry.name)}（${origin}）`;
      }),
    ),
    "</details>",
  ].join("\n\n");
}

function short(sha: string): string {
  return sha.slice(0, SHORT_SHA_LENGTH);
}

function bullets(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join("\n");
}

// 1つのコードの範囲にする。中身は HTML としても、通知の宛先としても読まれない。
// 改行は空白にする。空の行で段落が切れると、範囲の外に出るため。
// 中身の ` より長い ` の並びで囲む。中身が ` で始まるか終わるときは、囲みとつながらないよう空白で離す(両端の空白は1つずつ表示から除かれる)。
function code(text: string): string {
  const flat = text.replaceAll(/[\r\n]+/g, " ");
  const longest = Math.max(
    0,
    ...(flat.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  const padded =
    flat.startsWith("`") || flat.endsWith("`") ? ` ${flat} ` : flat;
  return `${fence}${padded}${fence}`;
}
