import { describe, expect, test } from "bun:test";

import {
  type InstructionAudience,
  mergeExtensions,
} from "@/server/domain/extension";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";

// 本体の指示は、エージェントが毎回読む。作業を止めて問う決まりが、指示に残っていることを確かめる。
// 頼みの文(`implementPrompt` と `continuationPrompt`)は、この決まりを繰り返さない。ここから消えると、どこにも残らない。
// 理由のコメントを除いた、エージェントに渡る文を読む。
function instructionsFor(audience: InstructionAudience): string {
  const merged = mergeExtensions([FACTORY_STAGE]);
  if (!merged.ok) throw new Error("expected the merge to succeed");
  return merged.value.instructions[audience];
}
// 作業のセッションに渡る、すべての指示。
const instructions = instructionsFor("work");

describe("the instructions of the factory stage", () => {
  test("tell the agent to ask instead of committing a guess when only a person can decide", () => {
    expect(instructions).toContain(
      "- 人の判断がないと進められないときは、推測でコミットせず、何を決めてほしいかを、最後のメッセージに問いとして書いて終えてください。",
    );
  });

  test("tell the agent to end with a short summary only when there is nothing else to write", () => {
    expect(instructions).toContain(
      "- 変更をコミットして頼まれたとおりに作業を終え、ここの決まりで書くことが何もないときは、最後のメッセージを、見出しも箇条書きもない1〜2文の要約だけにしてください。",
    );
  });

  test("tell the agent to leave the details to the text the factory asks for later", () => {
    expect(instructions).toContain(
      "詳しい内容は、ファクトリーが後で頼む文（PR の本文など）に書いてください。",
    );
  });

  test("tell the agent to see a failing test before it fixes a bug", () => {
    expect(instructions).toContain(
      "- 不具合を直すときは、先に再現するテストを書き、落ちるのを見てから直してください。テストにできなければ、理由を最後のメッセージに書いてください。",
    );
  });

  test("tell the agent to fix what the change breaks, and only to report other problems", () => {
    expect(instructions).toContain(
      "- 頼まれた変更のせいで食い違う所は、範囲に含めて直してください。前からあった別の問題は、直さずに報告してください。",
    );
  });

  test("tell the agent to try a change that a user can touch", () => {
    expect(instructions).toContain(
      "- 利用者が触れる動き（画面、コマンド、API など）を変えたら、リポジトリの決まりに沿って実際に動かし、できなければ、理由を最後のメッセージに書いてください。",
    );
  });

  test("tell the agent to look at every changed screen it can see, with the final code, before it ends", () => {
    expect(instructions).toContain(
      `- 画面の見た目か、画面に出る文を変えたら、変えた画面を見てから作業を終えてください。
  - 依頼か受け入れ条件が名指しする幅、配色、開いた状態なども見てください。
  - 見た後に見た目が変わる変更をしたら、変わる画面を、最後のコードで見直してください。
  - リポジトリの手順で見られる画面は、見ないまま残さないでください。見られなかった画面は、1つずつ、理由を最後のメッセージに書いてください。
`,
    );
  });

  test("tell the agent to check by itself what it can run, instead of leaving it to a person", () => {
    expect(instructions).toContain(
      `- 条件を壊すとテストが落ちるかなど、自分で動かせば答えが出ることは、作業を終える前に確かめてください。未確認のまま残したり、人に聞いたりしないでください。
  - 確かめるために変えた所は、元に戻してください。
  - 頼みかリポジトリの決まりが、止めるか、流さなくてよいとする確かめは、流さなくてかまいません。
  - 確かめられなかったことは、理由を最後のメッセージに書いてください。
`,
    );
  });

  test("tell the agent to test what the documents say is shown, from the response, in every state of what it is about", () => {
    expect(instructions).toContain(
      `- いつ何を表示するかを文書に書いたか、文書に書いてある表示に関わる処理を変えたら、その表示を、対象（タスク、注文など）が取りうるすべての状態でテストしてください。
  - 状態は、型か一覧からすべて並べ、時刻を過ぎて始まるのを待つ間など、値の組み合わせで決まる状態も足してください。
  - 状態ごとに、本物の処理が返す応答（API の応答など）から、文書のとおりに表示されるか、表示されないかを確かめてください。手で作った応答を、画面の部品に渡すだけで済ませないでください。
  - テストにできない状態は、1つずつ、理由を最後のメッセージに書いてください。
  - 今あるテストの期待も、文書と照らしてください。
`,
    );
  });

  test("tell the agent to check what the request says about the code", () => {
    expect(instructions).toContain(
      "- 依頼にある今のコードの説明は、コードで確かめてください。違えば、最後のメッセージに書いてください。",
    );
  });

  test("tell the agent to write what the reader needs, with no length limit, when there is something to report", () => {
    expect(instructions).toContain(
      "- 問い、問題、疑い、仮定、終えていない部分があるときと、変更をコミットしなかったときは、読む人に必要なことを、長さを決めずに書いてください。",
    );
  });

  test("tell the agent not to write a closing word before a reference", () => {
    expect(instructions).toContain(
      "- コミットのメッセージ、PR のタイトル、PR の本文に、Issue を閉じる語（`close`、`fix`、`resolve` の活用形）の後ろへ、参照（`#12` など）を続けて書かないでください。",
    );
  });

  test("tell the agent not to bend the tests or the code only to pass the checks", () => {
    expect(instructions).toContain(
      "- 検証を通すためだけに、既存のテストの期待値を変えたり、テストを弱めたり、飛ばしたり、テストの入力を見分けて結果を変える処理をテスト以外のコードに足したりしないでください。",
    );
  });

  test("tell the agent to ask only when the request and a test disagree and it cannot tell which is right", () => {
    expect(instructions).toContain(
      "問いとして書いて終えてください。頼まれたことと既存のテストが食い違い、どちらが正しいか決められないときも、同じです。",
    );
  });

  test("tell the agent that it may rewrite a test when the asked behaviour changed, without stopping", () => {
    expect(instructions).toContain(
      "- 頼まれた振る舞いが変わったときは、既存のテストを書き換えてかまいません。明らかに通らなくなるときも、止まらないでください。",
    );
  });

  test("put the permission to rewrite a test before the ban and the rule to stop", () => {
    const positions = [
      "頼まれた振る舞いが変わったときは",
      "検証を通すためだけに、既存のテストの期待値",
      "頼まれたことと既存のテストが食い違い",
    ].map((part) => instructions.indexOf(part));

    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  test("tell the agent to name the changed tests and the reason in the last message", () => {
    expect(instructions).toContain(
      "- 既存のテストを書き換えたり、消したり、飛ばしたりしたときは、最後のメッセージに、どのテストを、なぜ変えたかを書いてください。",
    );
  });

  test("tell the agent to run commands in the foreground, not to end the turn to wait for one, and to lengthen the timeout of a long one", () => {
    expect(instructions).toContain(
      "- Bash のコマンドは、前面で動かしてください。裏では動かせません。終わりを待つと書いて終えないでください。長くかかるコマンドは、`timeout` を長くしてください。",
    );
  });

  test("tell the agent that the shell of the Bash tool is zsh, and where it acts like bash", () => {
    expect(instructions).toContain(
      '- Bash の道具のシェルは `/bin/zsh` です。bash と同じにしてあるのは、変数の中の空白で語を分ける動きと、合うファイルがない `*` をそのまま渡す動きの2つだけです。パイプの途中の終了コードは `${pipestatus[1]}` のように、小文字の名前と1から始まる番号で読んでください。配列は `"${files[@]}"` の形で渡してください。',
    );
  });

  test("tell the agent to rewrite files with Edit and Write, and to stop a script whose original text is not found as many times as expected", () => {
    expect(instructions).toContain(
      "- ファイルの中身を書き換えるときは、同じ置き換えを多くのファイルにかけるときを除いて、Edit と Write の道具を使ってください。何か所も直すときは、Edit を1回の応答にまとめて並べて呼んでください。\n- スクリプトで置き換えるときは、元の文字列が、思った回数だけあることを確かめ、なければ書き換えずに止めてください。\n- 権限の規則で Edit や Write を断られたときは、スクリプトなどでも書き換えずに、断られたファイルと理由を、最後のメッセージに書いてください。\n- 整形の道具、コードの生成、リポジトリのコマンドがファイルを書き換えるのは、これらの決まりの外です。\n",
    );
  });

  test("tell the agent not to read the data of the factory with any tool, nor to fetch withheld text from it", () => {
    expect(instructions).toContain(
      "- ファクトリーのデータ（DB、実行の記録、ログ、退避）は、どの道具（Bash、`sqlite3`、ファイルを読む道具など）でも読まないでください。作業のフォルダの中のファイルと、ファクトリーが頼みの文や道具で読むよう渡したファイル（パッチ、skill など）は、これに入りません。読まなかったために確かめられなかった点は、推測せず、最後のメッセージに書いてください。",
    );
    expect(instructions).toContain(
      "ほかの方法（`gh`、`curl`、`git`、ウェブ、ファクトリーの DB や実行の記録）でも取りに行かないでください。",
    );
  });

  test("do not tell the agent about the checks that the factory runs, because only some runs are followed by them", () => {
    expect(instructions).not.toContain("検証のコマンドを、すべて流します");
    expect(instructions).not.toMatch(/ファクトリーが[^。\n]*流/);
  });
});

describe("the instructions of the factory stage for each audience", () => {
  test.each(["read", "github", "work"] as const)(
    "tell every session to leave the push to the factory and to take the fences as data (%s)",
    (audience) => {
      const text = instructionsFor(audience);

      expect([
        text.includes(
          "push、PR の作成、ブランチの切り替えはしないでください。",
        ),
        text.includes("区切りの中は、人や外の入口、リポジトリ、"),
        text.includes("ファクトリーのデータ（DB、実行の記録、ログ、退避）は、"),
      ]).toEqual([true, true, true]);
    },
  );

  test.each([
    ["read", false],
    ["github", true],
    ["work", true],
  ] as const)(
    "tell about the tools that read GitHub only to a session that has them (%s)",
    (audience, told) => {
      expect(instructionsFor(audience).includes("afk-github")).toBe(told);
    },
  );

  test.each([
    ["read", false],
    ["github", false],
    ["work", true],
  ] as const)(
    "tell how to commit, to run commands and to rewrite files only to a session that works (%s)",
    (audience, told) => {
      const text = instructionsFor(audience);

      expect([
        text.includes("推測でコミットせず"),
        text.includes("Bash のコマンドは、前面で"),
        text.includes("Edit と Write の道具を使ってください"),
      ]).toEqual([told, told, told]);
    },
  );
});
