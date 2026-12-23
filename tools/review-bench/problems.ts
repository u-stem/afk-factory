/**
 * PR 前のレビューの指示文とモデルを測る、過去に見落とした欠陥の問題集。
 *
 * 足し方と、答えを書いてよい欄は docs/development/review-bench.md の「問題の足し方」にある。
 */

/** 1件の欠陥。 */
export type Defect = {
  /** 欠陥の名前。`<PR の番号>-<短い英語>` で、問題集の中で重ならない。 */
  readonly id: string;
  /** 欠陥のあるファイル。リポジトリ直下から。 */
  readonly file: string;
  /** 何が誤りか。判定のエージェントにだけ渡す。 */
  readonly what: string;
  /** 見つけたと言える条件。判定のエージェントにだけ渡す。 */
  readonly foundWhen: string;
};

/** 1回のレビューで読む変更。同じコミットの欠陥は、まとめて持つ。 */
export type Problem = {
  readonly pr: number;
  /** 比べる元のコミット。40桁。 */
  readonly base: string;
  /** 欠陥を含むコミット。40桁。 */
  readonly head: string;
  /** レビューに渡す、作業項目のタイトル。変更の目的だけを書き、欠陥の答えになる文を書かない。 */
  readonly title: string;
  /** レビューに渡す、作業項目の説明。タイトルと同じ決まりである。 */
  readonly description: string;
  /** ふだん流すか。差分の小さいコミットから選ぶ。 */
  readonly everyday: boolean;
  readonly defects: readonly Defect[];
};

export const PROBLEMS: readonly Problem[] = [
  {
    pr: 287,
    base: "6b7ee8a541b7cd75b86321d5f264c8bfd50ac332",
    head: "3d32d62c6ddbacbb1c02331aa5b24ab7ee702935",
    title: "片づいた指摘のスレッドを、再レビューの後に解決済みにする",
    description:
      "再レビューが片づいたと判断した指摘について、GitHub のレビューのスレッドを、ファクトリーが解決済みにする。解決した後も、人の返信を受けて、再レビューを始められるようにする。",
    everyday: false,
    defects: [
      {
        id: "287-unread-reply",
        file: "src/server/domain/review-reply.ts",
        what: "ファクトリーが解決したスレッドでは、解決した時刻より後の返信だけを候補にする。解決の前に書かれ、再レビューが本文を読んでいない返信は、候補にならず、見た返信としても記録されずに埋もれる。",
        foundWhen:
          "解決の時刻までに書かれた返信のうち、再レビューが読んでいないものが、数えられないか、埋もれることを指摘している。",
      },
    ],
  },
  {
    pr: 361,
    base: "51c431102ff2d329a17149168e2f523e13a75714",
    head: "7b5fafe72fc66af9aaeac70dffe3c5f69aa45602",
    title: "1つの DB を使うサーバーを、1つだけにする",
    description:
      "同じ DB を2つのサーバーが同時に使わないよう、起動のときに鍵を取る。取れなければ、鍵を持つサーバーを伝えて終わる。DB を作り直す道具も、同じ鍵を確かめる。",
    everyday: false,
    defects: [
      {
        id: "361-linux-lock-test",
        file: "src/server/infrastructure/db/database-lock.medium.test.ts",
        what: "鍵のファイルを生の記述子で開いて閉じた後も、鍵が残ると期待するテストがある。Linux の POSIX の助言ロックでは鍵が外れるので、Linux の CI で落ちる。コメントも、落ちることを前提にしている。",
        foundWhen:
          "鍵のファイルを開いて閉じた後も鍵が残ることを期待するテストが、Linux か CI で落ちることを指摘している。",
      },
    ],
  },
  {
    pr: 368,
    base: "b6a1c2625548739abd6635c5bbd3316caa6d9750",
    head: "c5db5ea01f8527d5fd419a006951313319f3a5a9",
    title: "金額か時間の上限に達しても、検証を通った変更の PR を作る",
    description:
      "PR の題と本文を書かせる起動が、実行の金額か時間の上限に達すると、検証を通った変更が失われていた。上限に達したときは、作業項目のタイトルと、実装の最後のメッセージを、代わりの文に使って PR を作る。本文の後ろには、ファクトリーの記録を足す。代わりの文は、長さと形を整える。",
    everyday: true,
    defects: [
      {
        id: "368-list-fence",
        file: "src/server/domain/markdown-code.ts",
        what: "開いたままのフェンスを、字下げのない行で閉じる。箇条書きの中のフェンスでは、その行が箇条書きの外に出て、新しいフェンスを開くので、後ろに足すファクトリーの記録がコードとして描かれる。",
        foundWhen:
          "箇条書きの中か、字下げしたフェンスを、字下げのない行で閉じると、正しく閉じないか、後ろの文がコードになることを指摘している。",
      },
    ],
  },
  {
    pr: 370,
    base: "d3c07cec5325e2bddbe582a56426a67749c735a8",
    head: "5f0f829034aa848f326d864c0fbd46f467e48821",
    title: "入力待ちと失敗の画面で、何が起きたかを読みやすくする",
    description:
      "入力待ちと失敗の詳細の画面を整える。知らせの帯は、起きたことを日本語で言う。失敗の詳細の箱には、帯と重ならない出力を出す。コマンドの出力は、行の頭から始まる末尾を残し、省いた量を伝える。",
    everyday: false,
    defects: [
      {
        id: "370-factory-sentence",
        file: "src/client/features/work-items/lib/failure-output.ts",
        what: "失敗の詳細の箱から、ファクトリーの最初の文を、いつも消す。知らせの帯が同じことを言わない実行でも消すので、理由が画面のどこにも出ない。",
        foundWhen:
          "帯が同じことを言わない場合にも、箱からファクトリーの文を省き、理由が見えなくなることを指摘している。",
      },
      {
        id: "370-long-line-tail",
        file: "src/server/application/run-work-item-context.ts",
        what: "outputTail が、行の頭から始まる末尾だけを残す。上限の大半を占める長い行があり、その後に短い行が続くと、長い行を丸ごと捨てて、短い行だけを残し、出力のほとんどを失う。",
        foundWhen:
          "長い行の後に短い行が続く出力で、outputTail が長い行を丸ごと捨て、残る量が上限よりずっと少なくなることを指摘している。",
      },
    ],
  },
  {
    pr: 377,
    base: "05325579f593802b719e5fdc0a84d5dabd74a1e1",
    head: "20bfa455c6b50b9a432f7aa5a7df79eb85f9dd02",
    title: "サービスを新しい版に上げるコマンドを足す",
    description:
      "afkctl update で、サービスを止め、最新のリリースに切り替えて、起こし直す。失敗したら、できるときは元の版に戻し、戻せないときは、今の状態と、手で行う手順を伝える。",
    everyday: false,
    defects: [
      {
        id: "377-stop-failed",
        file: "src/cli/service/update.ts",
        what: "失敗の後始末で、サービスを止める操作の失敗を握りつぶす(stopQuietly)。止められなかったときも「サービスは、止めたままです」と伝える。",
        foundWhen:
          "サービスを止められなかったか、止まったかを確かめられなかったときにも、止めたままだと伝えることを指摘している。",
      },
    ],
  },
  {
    pr: 462,
    base: "2cdb30cef3051bccf82984fa2d23d4aba5210a7b",
    head: "271e286299d29188cda3a111bb9aeba4f48f9d91",
    title: "Issue と PR を、次の間隔を待たずに読む「同期」のボタンを足す",
    description:
      "作業項目の一覧の帯に「同期」のボタンを足す。押すと、ラベルを付けた Issue と PR を、すぐに読む。読んでいる間は、その様子を出し、最後に読んだ時刻をツールチップに出す。",
    everyday: false,
    defects: [
      {
        id: "462-reading-while-held",
        file: "src/server/application/github-intake-status.ts",
        what: "頼みの印(pending)は、見張りの回が始まるまで下りない。作業の開始を止めている間は回が始まらないので、止めが解けるまで「読んでいます」が残る。",
        foundWhen:
          "作業の開始を止めている間か、見張りの回が始まらない間に同期を頼むと、読んでいる表示が終わらないことを指摘している。",
      },
      {
        id: "462-disabled-button",
        file: "src/client/features/factory/components/github-sync-button.tsx",
        what: "同期の間、ボタンを disabled にする。フォーカスを保つために aria-disabled を使うという、画面の決まりに反する。",
        foundWhen:
          "同期の間に disabled を使うことについて、aria-disabled を使う決まりへの違反か、フォーカスが失われることを指摘している。",
      },
    ],
  },
  {
    pr: 462,
    base: "2cdb30cef3051bccf82984fa2d23d4aba5210a7b",
    head: "8e1a753a8891a67cd5e6f2ed9c3e33f62e614e49",
    title: "Issue と PR を、次の間隔を待たずに読む「同期」のボタンを足す",
    description:
      "作業項目の一覧の帯に「同期」のボタンを足す。押すと、ラベルを付けた Issue と PR を、すぐに読む。読んでいる間は、その様子を出し、最後に読んだ時刻をツールチップに出す。画面の通し確認にも、ボタンを押す流れを足す。",
    everyday: false,
    defects: [
      {
        id: "462-hover-after-click",
        file: "e2e/pipeline/watchers.e2e.ts",
        what: "ボタンをマウスで押した直後に、ポインターを外へ動かさずに hover() する。押すとツールチップは閉じ、ポインターが一度出るまで開き直らないので、次のツールチップの確かめが落ちる。",
        foundWhen:
          "click の後に、ポインターを外へ動かさずに hover しても、ツールチップが開かず、テストが落ちるか不安定になることを指摘している。",
      },
    ],
  },
  {
    pr: 473,
    base: "c702b039a79f97bd1265095641eda5515da60afa",
    head: "934cd98bc12734870cd17947d80256c1d8f5d5a5",
    title: "レビューする差分を手元から返し、読まなかったファイルを伝える",
    description:
      "レビューのエージェントに、PR の差分を、手元の複製から、ページに分けて返す。返した分から、エージェントが差分を読んだファイルを数え、読まなかったファイルを、レビューの結果に載せる。",
    everyday: false,
    defects: [
      {
        id: "473-skipped-pages",
        file: "src/server/domain/diff-text.ts",
        what: "filesEndingIn は、ページにファイルの節の終わりが入っていれば、そのファイルを読んだと数える。始まりを飛ばしたページを読むと、ほとんど返していないファイルも、読んだことになる。",
        foundWhen:
          "ページを飛ばすか、途中の位置から読むと、一部しか返していないファイルも、読んだと数えることを指摘している。",
      },
    ],
  },
  {
    pr: 498,
    base: "e242bf71199a16a191a501d034fd90b980855a58",
    head: "f6a4f6a1e7599a551f5c2a78f97d1be9bec030ef",
    title: "修正の後の再レビューで、動かしてよいかの判断を軽くする",
    description:
      "前のレビューがコードを動かした PR に、ファクトリーの修正が push したときは、コードを動かしてよいかを、前の先頭からの差分だけで判断してよいと、再レビューのエージェントに伝える。",
    everyday: true,
    defects: [
      {
        id: "498-untrusted-previous",
        file: "src/server/domain/finding-fix-rereview.ts",
        what: "fixDiffBase は、前のレビューの結果を再レビューの頼みに渡すかを見ない。渡さず、PR を最初から確かめさせる再レビューでも、差分だけで判断してよいと伝える。",
        foundWhen:
          "前のレビューの結果を渡さない(信頼しない)再レビューでも、差分だけの判断を許してしまうことを指摘している。",
      },
    ],
  },
  {
    pr: 515,
    base: "7e7f3ca61216290ed158c4faf8a59b8f93ee495d",
    head: "0af74f7c62f8c17f8b0b325eaac36eb77ff741b4",
    title: "確かめられる PR ができたら、afkctl wait が返るようにする",
    description:
      "確認待ちの PR の CI とレビューが終わり、人が確かめられるようになったら、afkctl wait が返るようにする。サーバーは、確かめられる PR の一覧を、ファクトリーの状態に載せる。",
    everyday: true,
    defects: [
      {
        id: "515-old-head-ci",
        file: "src/server/application/sync-pull-requests.ts",
        what: "PR の先頭のコミットが動いたのに、新しい先頭の CI を読めなかったときは、記録を書き換えない。前の先頭の「CI が終わった」記録が残り、確かめられる PR に挙がる。",
        foundWhen:
          "先頭が替わり、CI を読めなかったときに、前の先頭の終わった CI の記録が残ることを指摘している。",
      },
      {
        id: "515-pending-rereview",
        file: "src/server/application/get-factory.ts",
        what: "レビューが動いているかを、レビューの項目の状態だけで見る。修正の後の再レビューがまだ始まっていない間は、再レビューを待たずに、確かめられる PR に挙げる。",
        foundWhen:
          "修正の後の再レビューが、判断待ちか、始まる前の間でも、確かめられる PR に挙げることを指摘している。",
      },
    ],
  },
  {
    pr: 515,
    base: "7e7f3ca61216290ed158c4faf8a59b8f93ee495d",
    head: "2a1836fd54a229a70d897a3d78c926aa36278a3a",
    title: "確かめられる PR ができたら、afkctl wait が返るようにする",
    description:
      "確認待ちの PR の CI とレビューが終わり、人が確かめられるようになったら、afkctl wait が返るようにする。サーバーは、確かめられる PR の一覧を、ファクトリーの状態に載せる。",
    everyday: false,
    defects: [
      {
        id: "515-backoff-stale-ci",
        file: "src/server/application/sync-pull-requests.ts",
        what: "回数の上限に当たって取り込みを控える10分の間は、回ごと飛ばすので、CI の記録を捨てない。その間に修正が push して終わると、前の先頭の CI の記録で、確かめられる PR に挙がる。",
        foundWhen:
          "取り込みを控える間か、取り込みの回の間に、修正が始まって終わると、前の先頭の CI の記録が使われることを指摘している。",
      },
      {
        id: "515-rollup-failure",
        file: "src/server/infrastructure/gh/gh-pull-request-states.ts",
        what: "チェックの集まりの状態が FAILURE か ERROR なら、CI が終わったとみなす。GitHub は、チェックが1つ落ちると、ほかが動いていても FAILURE にするので、動いている途中で、確かめられる PR に挙がる。",
        foundWhen:
          "集まりの状態が FAILURE か ERROR でも、ほかのチェックがまだ動いていることがあり、早く終わったとみなすことを指摘している。",
      },
    ],
  },
  {
    pr: 522,
    base: "0119e6576755f03abd07a74b185e5239b3a2fcf6",
    head: "4b7a3cd54fd8768e623fc65912b31a11084b73a9",
    title: "ファイルの書き換えに、Edit と Write を使うよう頼む",
    description:
      "エージェントが、スクリプトの置き換えで、元の文字列が見つからないまま黙って進むことがある。本体の指示で、書き換えには Edit と Write を使わせ、スクリプトで置き換えるときは、元の文字列の数を確かめさせる。",
    everyday: true,
    defects: [
      {
        id: "522-permission-bypass",
        file: "src/server/infrastructure/agent/factory-stage/instructions.md",
        what: "拡張の権限の規則で Edit と Write を使えないときは、スクリプトで書き換えるよう頼む。書き換えを禁じる規則を、エージェントに回り込ませる指示になる。",
        foundWhen:
          "権限の規則で Edit や Write が断られたときに、スクリプトで書き換えさせることが、規則の回り込みになることを指摘している。",
      },
    ],
  },
  {
    pr: 535,
    base: "a3befff71e3af000a3110e75cc783f05b6d98dd9",
    head: "bbe9c69b04eb83c2017fa85546304a26a7471aaa",
    title: "確かめられる PR の CI を、チェックを1つずつ見て決める",
    description:
      "チェックが1つ落ちると、ほかが動いていても、集まりの状態は FAILURE になる。確かめられる PR の CI が終わったかを、集まりの状態ではなく、チェックを1つずつ見て決める。",
    everyday: true,
    defects: [
      {
        id: "535-expected-rollup",
        file: "src/server/infrastructure/gh/gh-pull-request-states.ts",
        what: "集まりの状態が EXPECTED(必須のステータスがまだ報告されていない)でも、見なくなった。終わったチェックが1つでもあれば、必須の CI が始まる前に、終わったとみなす。",
        foundWhen:
          "EXPECTED か、まだ報告されていない必須のチェックがあるときに、CI が終わったとみなすことを指摘している。",
      },
    ],
  },
  {
    pr: 546,
    base: "b660c37c75b235f8667296866db347da5216e032",
    head: "57c7892c51fc80079b509a67abe7095d318b1479",
    title: "設計の答えに、作業項目を分ける案の欄を読めるようにする",
    description:
      "設計の答えに、子の作業項目に分ける案の欄を足す準備をする。この変更では、読む側と保存する形だけを用意し、エージェントには、まだ案を頼まない。今の設計の段の動きは変えない。",
    everyday: true,
    defects: [
      {
        id: "546-unasked-split",
        file: "src/server/infrastructure/design-format.ts",
        what: "頼んでいない案の、形の合わないものだけを省く。形は合うが、組み立ての誤りか長さや件数の上限の超過がある案は、readDesign が答え全体を断る。設計を頼み直し、2回目も同じなら、実行が失敗する。",
        foundWhen:
          "頼んでいない分ける案の、組み立ての誤りか上限の超過で、設計の答え全体が断られるか、頼み直しや失敗になることを指摘している。",
      },
    ],
  },
  {
    pr: 554,
    base: "2a320da0153aee5f6fc34dbdcaee80b4e26a0ec0",
    head: "61c1e5e3587f84b6afa2b59571bbac015939115d",
    title: "設計の分ける案を、画面と CLI に出す",
    description:
      "設計の段が書いた、作業項目を分ける案を、詳細の画面と afkctl show に出す。端末の外の afkctl show では、エージェントが書いた文を出さず、分ける案は番号だけを出す。",
    everyday: false,
    defects: [
      {
        id: "554-split-under-requirements",
        file: "src/cli/render/show.ts",
        what: "端末の外の出力で、分ける案の番号の行を、文書が設計かを見ずに足す。「要件」の節にも、設計の分ける案の番号が出る。",
        foundWhen:
          "分ける案の番号が、設計だけでなく、要件の節にも出ることを指摘している。",
      },
    ],
  },
  {
    pr: 600,
    base: "d03f70eb275b21be281cb8271133f4d21796972a",
    head: "62692214678064b4dbd6a7f20e88fb2b365e205e",
    title: "作業項目に開始日時を付け、それまで着手しない",
    description:
      "作業項目に開始日時を付けられるようにする。その時刻になるまで、自動では着手しない。一覧、詳細、afkctl に、いつから始まるかを出す。",
    everyday: false,
    defects: [
      {
        id: "600-old-server",
        file: "src/shared/start-after-text.ts",
        what: "startAfter が null かだけを確かめる。古いサーバーの応答には欄がなく undefined なので、無効な日時を書式にかけ、afkctl が RangeError で終わる。",
        foundWhen:
          "startAfter のない(undefined の)応答、つまり古いサーバーとの組み合わせで、例外になるか、誤った日時になることを指摘している。",
      },
    ],
  },
  {
    pr: 605,
    base: "766a16fdf9988d477aacf0355ef59b214286000e",
    head: "13c1a418bdac9656db066536123528b267749feb",
    title: "作業項目の開始日時を、追加と編集の画面で決められるようにする",
    description:
      "作業項目の追加と編集のダイアログに、開始日時の欄を足す。入力は、ほかの欄と同じく下書きに残し、閉じて開き直しても続けられるようにする。開始日時を待つ項目は、一覧で別の節に並べる。",
    everyday: false,
    defects: [
      {
        id: "605-partial-date-draft",
        file: "src/client/features/work-items/lib/edit-form.ts",
        what: "日時の欄を途中まで消すと、値は空になる。編集の下書きは、それを開始日時を消す変更として残す。閉じて開き直すと誤りが出ず、次の保存で、開始日時が黙って消える。",
        foundWhen:
          "編集で日時を途中まで消して閉じると、空の値が下書きに残り、後の保存で開始日時が消えることを指摘している。",
      },
    ],
  },
  {
    pr: 605,
    base: "766a16fdf9988d477aacf0355ef59b214286000e",
    head: "a3c1223f4d3957537b52523a437007729fcfae83",
    title: "作業項目の開始日時を、追加と編集の画面で決められるようにする",
    description:
      "作業項目の追加と編集のダイアログに、開始日時の欄を足す。入力は、ほかの欄と同じく下書きに残し、閉じて開き直しても続けられるようにする。開始日時を待つ項目は、一覧で別の節に並べる。",
    everyday: false,
    defects: [
      {
        id: "605-draft-after-close",
        file: "src/client/features/work-items/hooks/use-edit-work-item-form.ts",
        what: "下書きを書く処理は、ダイアログを閉じた後も、画面の読み直しで動く。閉じると欄がなく、途中まで消したことを見分けられないので、空の開始日時を下書きに書き、次の保存で開始日時が消える。",
        foundWhen:
          "閉じた後の読み直しか再描画で、下書きが書き直され、途中まで消した開始日時が空として残ることを指摘している。",
      },
    ],
  },
  {
    pr: 606,
    base: "eda085bb3f99aef0d6f5635066af533986d87585",
    head: "21eee7cadb31c861f155aa29f1b4733d87ef59b1",
    title: "開始日時を、よく使う候補から選べるようにする",
    description:
      "開始日時の欄を、日時を直に打つ入力から、候補とカレンダーから選ぶボタンに替える。ボタンには、選んだ日時を出す。",
    everyday: false,
    defects: [
      {
        id: "606-next-year-label",
        file: "src/client/features/work-items/components/start-after-field.tsx",
        what: "ボタンの幅が w-56 で固定で、文は truncate で切る。年の付く日時(来年の日時)は幅に収まらず、時刻が省略されて読めない。",
        foundWhen:
          "年を含む長い日時が、ボタンの幅に収まらず、時刻か末尾が切れることを指摘している。",
      },
    ],
  },
  {
    pr: 652,
    base: "a5133b12260a6c7b234d30cc2a24805eb3423d6c",
    head: "56bca3667333cd9e667f54c52b36f0e082154835",
    title: "自動の衝突の解消を、レビューの指摘の扱いが決まるまで待たせる",
    description:
      "自動の衝突の解消が、レビューの間に PR の先頭を動かすと、レビューの指摘が修正に渡らない。レビューが終わり、指摘を渡すか渡さないかが決まるまで、衝突の解消を並べず、始めない。待つのは、長くて3日までにする。",
    // 差分は小さくないが、ふだん流す。差分が触れていないファイルに欠陥があるのは、この問題だけのため。
    everyday: true,
    defects: [
      {
        id: "652-auto-conflict-request",
        file: "src/shared/next-step-text.ts",
        what: "この変更で、サーバーは、ファクトリーが並べた衝突の解消だけの依頼の中身を、レビューの指摘に差し替えて渡すようになった。案内の文は変えていないので、指摘でない中身を1件でも含む依頼には指摘を足さないと言い、「渡されずに終わる」という案内は、実際と逆になる。",
        foundWhen:
          "自動の衝突の解消だけの依頼が並ぶ間の案内が、指摘を渡すサーバーの実際の動きと食い違うことを指摘している。",
      },
    ],
  },
  {
    pr: 654,
    base: "0c6e160264b28aa8c8f33521e410c9290e92d22d",
    head: "f6b3cdb0bb4d9aed143237ca1f3436c645648f54",
    title: "ミューテーションテストの報告から、型検査が捕まえる変異を除く",
    description:
      "型検査が落とす変異は、テストが足りないことを示さない。生き残った変異を1つずつ当てて型検査を流し、型が食い違うものを、報告から除く。",
    everyday: true,
    defects: [
      {
        id: "654-unused-names",
        file: "tools/mutation/typecheck.ts",
        what: "リポジトリの設定の noUnusedLocals と noUnusedParameters が効いたまま、型検査を流す。変数や引数が使われなくなっただけの変異も、型の誤りとして除くので、足りないテストを示す変異が報告から消える。",
        foundWhen:
          "使われなくなった変数、引数、import の誤り(noUnusedLocals など)だけで、変異が報告から除かれることを指摘している。",
      },
    ],
  },
  {
    pr: 667,
    base: "20651bba54a89b9f52e03f3f19622ea41a8c542b",
    head: "73ff1080f74a68a8a8f6032d9c10ed17cb9460cc",
    title: "PR を確かめられるようになるまで、afkctl wait で待てるようにする",
    description:
      "afkctl wait に --for checkable を足す。項目の PR を人が確かめられるようになったら返る。待っても進まず、人が動かす必要がある状態になったら、理由を伝えて、別の終了コードで終わる。",
    everyday: true,
    defects: [
      {
        id: "667-start-blocker",
        file: "src/cli/commands/wait.ts",
        what: "着手できない理由(startBlocker)を見ない。リポジトリが決まっていない、設定がないなど、人が解くまで着手できない項目で、時間切れまで待ち続ける。",
        foundWhen:
          "着手待ちの項目が、人が解くまで着手できない理由を持つときに、終わらずに待ち続けることを指摘している。",
      },
    ],
  },
];

/**
 * 流す問題を選ぶ。
 *
 * 欠陥の名前で選んだときは、選んだ欠陥だけを判定する。
 *
 * @param problems 問題集。
 * @param wanted `everyday` はふだん流す印の付いた問題、`all` はすべて。配列なら、欠陥の名前。
 * @returns 問題集の順の問題。
 * @throws 知らない名前があるとき。
 */
export function selectProblems(
  problems: readonly Problem[],
  wanted: "everyday" | "all" | readonly string[],
): readonly Problem[] {
  if (wanted === "all") return problems;
  if (wanted === "everyday") {
    return problems.filter((problem) => problem.everyday);
  }
  const known = new Set(
    problems.flatMap((problem) => problem.defects.map((defect) => defect.id)),
  );
  const unknown = wanted.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(`Unknown problems: ${unknown.join(", ")}`);
  }
  return problems.flatMap((problem) => {
    const defects = problem.defects.filter(({ id }) => wanted.includes(id));
    return defects.length === 0 ? [] : [{ ...problem, defects }];
  });
}
