# フロントエンドの作り方

この文書が、画面のデータの読み方と、1つだけを選ぶ組の部品と、動きの道具の使い方の SSOT である。

- 層の構成と依存の規則は [dependency-rules.md](./dependency-rules.md) にある
- 画面の決まり（いつ読み直すか、何を動かすか）は [docs/ui/principles.md](../ui/principles.md) にある

## 画面のデータ

- 画面のデータは、TanStack Router の loader で読む
  - 読み終えてから画面を描くので、読み込み中の空白が出ない
- ルートの loader は、サイドバーとコマンドパレットが使うものを読む
  - 生きているプロダクトの一覧と、ファクトリーの状態と、登録したリポジトリの状態である
  - どれも、読めなくても投げず、最後に読めた値を出し続ける
  - 「最新の内容を読めません」の知らせに入れるのは、プロダクトの一覧とファクトリーの状態だけである
    - リポジトリの状態は、案内の材料なので、入れない
    - 入れると、案内の読み取りの失敗が、すべての画面に出るため
- 改善案の一覧は、ルートの loader では読まず、その画面の loader が読む
  - 画面を開くたびに読むので、開き直すと、ほかの入口の変更が出る
  - 知らせは、その画面のルートにだけ付く
- コマンドパレットの作業項目の検索は、loader では読まず、打った文ごとに読む
  - 文は画面の場所ではないので、URL に置かないため
  - 古い文の要求は、`AbortController` で中断する
- データを変えたら、`router.invalidate()` で loader を読み直す
  - 読み直しの完了を待ってから、変えたことを知らせる
  - 知らせた時点で、後ろの画面に変更が入っているようにするため
- 画面を移る操作でも、データを変えたら、移動とは別に `router.invalidate()` を呼ぶ
  - ルートの loader（サイドバーのプロダクトの一覧と、ファクトリーの状態と、リポジトリの状態）は、画面の移動では読み直されないため
- 自分のサーバーの応答なので、応答を `zod` で検証しない
  - 例外は、AFK アシスタントの答えの流れである
    - 型付きのクライアントに載らない、1行に1つの JSON であるため
- 状態の変化は、読み直しで受け取る
- サーバーから押し出す形（SSE）にはしない
  - AFK アシスタントの答えだけは、質問の応答の中で、届いた順に読む
  - 仕組みが小さく、今の `router.invalidate()` の流れにそのまま乗るため

## API の呼び出し

- 画面の API の呼び出しは、`src/client/lib/api-client.ts` の `createApiClient` を通す
  - 要求に、このブラウザのアクセスキーを添える
  - `hc` や `fetch("/api…")` を直に呼ぶと鍵が付かないので、`src/architecture.medium.test.ts` が断る
- サーバーが 401 で断ると、呼び出しの約束は解決しない
  - 画面が丸ごとサインインの画面に替わるので、呼ぶ側は 401 を扱わない
  - 決まりは [docs/ui/sign-in.md](../ui/sign-in.md) にある

## 画面が古くなったことの検知

- サーバーの版が変わったことは、2つの信号で知る
  - ファクトリーの状態の `version.commit`
  - 配信中の HTML にある、スクリプトとスタイルシートの URL
    - 本番だけで使う（開発用のサーバーは、ファイルを直すたびに URL が変わる）
- 比べて、知らせる、読み込み直す仕組みは `src/client/hooks/use-outdated-screen.ts` にある
  - アプリの枠（`AppShell`）に1つだけ置く
- loader の読み直しは、作業が進んでいないと止まるので、それだけには頼らない
  - フックが、版を自分で確かめる（`AppShell` が渡す `probeServer`）
  - この読み取りは loader を通らないので、失敗しても、ファクトリーの知らせは出ない
- 人が使っている最中かは、`src/client/hooks/use-screen-activity.ts` が DOM から読む
  - 判定の規則は、DOM に触らない関数にある
    - `src/client/lib/outdated-screen.ts`
    - `src/client/lib/screen-busy.ts`
    - `src/client/lib/outdated-notice.ts`
    - `src/client/lib/served-assets.ts`
- 決まりは [docs/ui/principles.md](../ui/principles.md) の「画面が古くなったとき」にある

## 1つだけを選ぶ組

- 組は、`RadioGroup` と `RadioGroupItem` で書く
  - 場所は `src/client/components/ui/radio-group.tsx` である
  - Radix の `RadioGroup` は、直に import しない
  - `.oxlintrc.json` の `no-restricted-imports` が断る
- 理由は、Radix が組の枠にも `tabIndex=0` を付けるため
  - 枠が、ダイアログの最初のタブの止まり先に見える
  - 項目で Shift+Tab を押しても、フォーカスが組の外へ動かない
- 部品は、フォーカスが組の中にある間だけ、枠を `tabIndex=-1` にする
  - 判定は `src/client/lib/focus-inside.ts` にある
- 決まりは [docs/ui/principles.md](../ui/principles.md) の「1つだけを選ぶ組」にある

## 動きの道具

- 動きは motion（`motion/react`）で付ける
  - 出入り、ばね、位置の移動を、手で書いたタイマーや計算なしで書けるため
- 部品は `m.*` を使い、`motion.*` は使わない
  - `src/client/app/App.tsx` の `LazyMotion` が、`strict` で `motion.*` を止める
- motion で動かすボタンは、CSS の `transition` を色の項目に絞る（`MOTION_BUTTON_TRANSITION`）
  - `transition-all` は、motion が書く `opacity` と `transform` に重なり、動きを二重にするため

### `layout` と `layoutId`

- `LazyMotion` の機能は `domMax` にしている
  - `layout` と `layoutId` は、`domMax` にしかないため
  - バンドルは大きくなるが、手元で動かすアプリなので許す
- 選択の印が選んだものへ移る動きは、`layoutId` で書く
  - 位置を測るコード（`useLayoutEffect`、`ResizeObserver`）が要らない
  - 幅が変わって折り返しても、印は選んだものの中に置かれるので、ずれない
- `layoutId` は、部品ごとに `LayoutGroup` で範囲を区切る
  - `LayoutGroup` の `id` は `useId` で作る
  - 同じ部品が2つ描かれても、印を取り合わないため
- `layout` は、大きさが変わると、中身を `scale` で伸び縮みさせる
  - 文字を含む要素は `layout="position"` にして、位置だけを動かす
  - 角の丸みと影は `style` に書く
    - motion が伸び縮みを打ち消すのは、`style` の値だけである
    - `className` の値は歪む
- 大きさの変わる箱には、`layout` を付けない
  - 高さは `height: "auto"` の動きで変える
  - 大きさの違う2つを入れ替えるときは、不透明度で入れ替える
