# zeta 会話要約（非公式）

AIキャラクターチャット「zeta」のウェブ版で、これまでの会話を自動で要約する [Tampermonkey](https://www.tampermonkey.net/) 用ユーザースクリプトです。
要約は、あなた自身が用意したAIのAPI（Groq・DeepSeek・OpenRouter・Gemini・ローカルのOllamaなど）で作ります。

> ⚠ **非公式ツールです。** zeta（Scatter Lab）とは関係ありません。
> 会話内容を外部のAIサービスに送るため、zetaの利用規約に反する可能性があります。**使う場合は自己責任でお願いします。**

## できること

- 画面右下の「要約」ボタンから、これまでの会話を指定した文字数で要約
- ◯件ごとの自動要約、新しい発言だけを足していく更新
- 長い会話は区切って要約してからまとめる（最初の方が抜けにくい）
- 要約の手動編集、要約の指示文（AIへの条件）の編集
- 使った料金の目安カウンター
- PC（Chrome / Firefox）と Android（Firefox）に対応

## インストール

1. ブラウザに Tampermonkey を入れる
   - PC：Chrome / Edge / Firefox の拡張機能ストアから
   - Android：Firefox for Android の拡張機能から
   - Chrome では拡張機能の詳細で「ユーザースクリプトを許可する」をオンにする
2. 次のリンクを開き、Tampermonkey の画面で「インストール」を押す
   **https://raw.githubusercontent.com/emuee/Zeta_summary/main/zeta-summary.user.js**
3. 以後の更新は Tampermonkey が自動で取り込みます（すぐ欲しいときは Tampermonkey の「更新を確認」）

## 使い方

1. zeta のチャット画面を開き、右下の紫の「要約」ボタン → ⚙（設定）
2. 使うAIを選び、APIのURL・APIキー・モデル名を入れて「保存」
   | 例 | APIのURL | モデル名の例 |
   | --- | --- | --- |
   | Groq | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` |
   | DeepSeek | `https://api.deepseek.com/v1` | `deepseek-v4-flash` |
   | OpenRouter | `https://openrouter.ai/api/v1` | OpenRouter のモデル名 |
3. 初めてのチャットでは「上まで読み込む」→「最初から作り直す」（2回押しで確定）
4. あとは「要約を更新」または自動要約で、新しい発言の分だけ足されます

## プライバシーとセキュリティ

- **APIキーはスクリプトの中には入っていません。** 各自のブラウザの Tampermonkey の保存領域にだけ保存されます。
- 会話の内容は、あなたが設定したAIサービスにだけ送られます。このスクリプトの作者や GitHub には送られません。
- 使うAIサービスによっては、送った内容が学習などに使われることがあります。各サービスの規約を確認してください。
- 不具合報告で「発言の構造を調べる」の結果を貼るときは、会話の中身が含まれるので注意してください。

## 注意

- zeta の画面の作りが変わると動かなくなることがあります。
- 料金カウンターは目安です。正確な請求額は各AIサービスの管理画面で確認してください。
