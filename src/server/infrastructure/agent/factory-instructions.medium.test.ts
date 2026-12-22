import { describe, expect, test } from "bun:test";

import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";

// 本体の指示は、エージェントが毎回読む。作業を止めて問う決まりが、指示に残っていることを確かめる。
// 続きの頼みの文(`continuationPrompt`)と、実装の頼みの文(`implementPrompt`)にも、同じ決まりがある。
// 理由のコメントを除いた、エージェントに渡る文を読む。
const instructions = FACTORY_STAGE.instructions
  .map((file) => file.content)
  .join("\n");

describe("the instructions of the factory stage", () => {
  test("tell the agent not to commit a guess when only a person can decide", () => {
    expect(instructions).toContain(
      "- 人の判断がないと進められないときは、推測でコミットしないでください。",
    );
  });

  test("tell the agent to end with the question in the last message", () => {
    expect(instructions).toContain(
      "- そのときは、何を決めてほしいかを、最後のメッセージに問いとして書いて終えてください。",
    );
  });

  test("tell the agent to keep the summary short only when the work is complete as asked", () => {
    expect(instructions).toContain(
      "- 頼まれたとおりに作業を終え、変更をコミットし、人に問うことも、伝えるべき問題、疑い、置いた仮定、終えていない部分も、既存のテストの中身を書き換えたことも、消したことも、飛ばしたこともないときだけ、要約を 1〜2文にしてください。",
    );
  });

  test("tell the agent to use no heading or list in a short summary", () => {
    expect(instructions).toContain(
      "- 要約を 1〜2文にするときは、見出しや箇条書きを使わず、詳しい内容を書かないでください。",
    );
  });

  test("tell the agent to leave the details to the text the factory asks for later", () => {
    expect(instructions).toContain(
      "- 1〜2文の要約に書かなかった詳しい内容は、ファクトリーが後で頼む文（PR の本文など）に書いてください。",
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

  test("tell the agent not to change the expectations of existing tests only to pass the checks", () => {
    expect(instructions).toContain(
      "- 検証を通すためだけに、既存のテストの期待値を変えたり、テストを弱めたり、飛ばしたりしないでください。",
    );
  });

  test("tell the agent not to add code that recognises the inputs of a test", () => {
    expect(instructions).toContain(
      "- 検証を通すためだけに、テストの入力を見分けて結果を変える特殊な処理を、テスト以外のコードに足さないでください。",
    );
  });

  test("tell the agent to ask in the last message only when the request and a test disagree and it cannot tell which is right", () => {
    expect(instructions).toContain(
      "- 頼まれたことと既存のテストが食い違い、どちらが正しいか決められないときは、推測で書き換えず、人の判断がないと進められないときとして、最後のメッセージに問いとして書いて終えてください。",
    );
  });

  test("tell the agent that it may rewrite a test when the asked behaviour changed, without stopping for an obvious breakage", () => {
    expect(instructions).toContain(
      "- 頼まれた振る舞いが変わったために、既存のテストの中身を書き換える必要があるときは、書き換えてかまいません。頼んだ変更で、そのテストが明らかに通らなくなったときも、止まらずに書き換えてください。",
    );
  });

  test("put the permission to rewrite a test before the ban and the rule to stop", () => {
    const positions = [
      "頼まれた振る舞いが変わったために",
      "検証を通すためだけに、既存のテストの期待値",
      "頼まれたことと既存のテストが食い違い",
    ].map((part) => instructions.indexOf(part));

    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  test("tell the agent not to add code that recognises the inputs of a test", () => {
    expect(instructions).toContain(
      "- 検証を通すためだけに、テストの入力を見分けて結果を変える特殊な処理を、テスト以外のコードに足さないでください。",
    );
  });

  test("tell the agent to ask in the last message only when the request and a test disagree and it cannot tell which is right", () => {
    expect(instructions).toContain(
      "- 頼まれたことと既存のテストが食い違い、どちらが正しいか決められないときは、推測で書き換えず、人の判断がないと進められないときとして、最後のメッセージに問いとして書いて終えてください。",
    );
  });

  test("tell the agent that it may rewrite a test when the asked behaviour changed, without stopping for an obvious breakage", () => {
    expect(instructions).toContain(
      "- 頼まれた振る舞いが変わったために、既存のテストの中身を書き換える必要があるときは、書き換えてかまいません。頼んだ変更で、そのテストが明らかに通らなくなったときも、止まらずに書き換えてください。",
    );
  });

  test("put the permission to rewrite a test before the ban and the rule to stop", () => {
    expect(
      [
        "頼まれた振る舞いが変わったために",
        "検証を通すためだけに、既存のテストの期待値",
        "頼まれたことと既存のテストが食い違い",
      ].map((part) => instructions.indexOf(part)),
    ).toEqual(
      [...instructions.matchAll(/./g)].length > 0
        ? [
            instructions.indexOf("頼まれた振る舞いが変わったために"),
            instructions.indexOf("検証を通すためだけに、既存のテストの期待値"),
            instructions.indexOf("頼まれたことと既存のテストが食い違い"),
          ].sort((a, b) => a - b)
        : [],
    );
  });

  test("tell the agent to name the changed tests and the reason in the last message", () => {
    expect(instructions).toContain(
      "- 既存のテストの中身を書き換えたり、消したり、飛ばしたりしたときは、最後のメッセージに、どのテストを、なぜ変えたかを書いてください。",
    );
  });

  test("tell the agent to run commands in the foreground, not to end the turn to wait for one, and to lengthen the timeout of a long one", () => {
    expect(instructions).toContain(
      "- Bash のコマンドは、前面で動かしてください。バックグラウンドでは動かせないので、終わりを待つと書いて、作業を終えないでください。長くかかるコマンドは、Bash の道具の `timeout` を長くして動かしてください。",
    );
  });

  test("tell the agent that the shell of the Bash tool is zsh, and where it acts like bash", () => {
    expect(instructions).toContain(
      '- Bash の道具のシェルは `/bin/zsh` です。bash と同じにしてあるのは、変数の中の空白で語を分ける動きと、合うファイルがない `*` をそのまま渡す動きの2つだけです。パイプの途中の終了コードは `${pipestatus[1]}` のように、小文字の名前と1から始まる番号で読んでください。配列は `"${files[@]}"` の形で渡してください。',
    );
  });

  test("tell the agent to rewrite files with Edit and Write, and to stop a script whose original text is not found as many times as expected", () => {
    expect(instructions).toContain(
      "- ファイルの中身を書き換えるときは、同じ置き換えを多くのファイルにかけるときを除いて、Edit と Write の道具を使ってください。何か所も直すときは、Edit を1回の応答にまとめて並べて呼んでください。\n- 同じ置き換えを多くのファイルにかけるためにスクリプトで置き換えるときは、元の文字列が、思った回数だけあることを確かめ、なければ書き換えずに止めてください。\n- 権限の規則で Edit や Write を断られたときは、スクリプトなどのほかの手段でそのファイルを書き換えずに止め、断られたファイルと理由を、最後のメッセージに書いてください。\n- 整形の道具、コードの生成、リポジトリのコマンドがファイルを書き換えるのは、これらの決まりの外です。\n",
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
  });
});
