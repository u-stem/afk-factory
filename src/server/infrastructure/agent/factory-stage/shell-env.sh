# エージェントの Bash の道具が、コマンドの前に読み込むファイル(`CLAUDE_ENV_FILE`)。
# シェルは `/bin/zsh` である(`agentShellEnv`)。

# 囲いの中で動くはずのコマンドが、外で動いていたら、動かさずに終わる。
# 囲いは、claude の `CLAUDE_CODE_SHELL_PREFIX` に頼る。claude の更新で効かなくなっても、外で動かさないため。
# 目印のファイルは、囲いの中からは読めない。変数がなければ、囲いを使わない実行である。
if [[ -n "$AFK_CONFINEMENT_CANARY" ]] && { : <"$AFK_CONFINEMENT_CANARY" } 2>/dev/null; then
  echo "This command did not run: it is not inside the confinement of the factory." >&2
  exit 1
fi

# 標準入力を閉じる。
# 開いたままだと、入力を待つコマンドが、誰も書かない入力を待って止まる。
exec </dev/null

# 別名を消す。
# 利用者の設定が、コマンドの名前を別のコマンドに置き換えているのを、持ち込まないため。
unalias -a

# フォルダを移るたびに動く、利用者の関数を消す。
# 移るたびに一覧を出すような関数が、出力に混ざるか、コマンドを止めるため。
unset -f chpwd 2>/dev/null
chpwd_functions=()

# 合うファイルがない `*` を、そのままコマンドに渡す。
# 既定の zsh は、コマンドを動かさずに終わる。パイプの後ろでは、それが「該当なし」に見える。
setopt no_nomatch

# 引用符で囲まない変数を、空白で語に分ける。
# 既定の zsh は、変数に入れたコマンドの全体を、1つの名前として探す。
setopt sh_word_split
