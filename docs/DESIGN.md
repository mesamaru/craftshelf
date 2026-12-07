# CraftShelf v03 設計メモ

CraftShelf の次の版。作りを新しくし(TypeScript)、2 つの形で使えるようにする。

- **自分で入れて使う版(`mesamaru/craftshelf` の `dev`)**: v02 と同じく、自分のサーバー機に入れて使う。
- **サービス版(`mesamaru/craftshelf-server`)**: 多くの人が使えるサービスとして公開する。チームごとに分かれる。中身の多くは `dev` と同じ。違い(登録を閉じる・チームを 1 つにする・手元の保存先を使うなど)はこれから決める。

v02(Python、`main`)は、v03 へ移れるようにしたところで更新を終える。v03 は `dev` で作る(2026-10-24 から)。

## 方針

- **ファイルは利用者側だけに置く**。クラウド(このアプリ)が持つのは、目録(どのサーバーに何が入っているか)と指示だけ。配布元の規約・保存の費用・漏えいの心配を小さくするため。
- **まず無料**。利用の上限(サーバーの数・チームの人数など)だけを設ける。
- **手元のサーバー機の Docker で動かす**。公開の入口は Cloudflare Tunnel だけにする。利用者が増えたら、同じ compose を VPS へ移す。
- **バックアップは選べる**: NAS(SMB・NFS)と Cloudflare R2。家の中と外の両方に置くのを初期値にする。

## 全体の形

```
[CraftShelf v03(このアプリ)]  TypeScript / TanStack Start / PostgreSQL + Drizzle / Better Auth
   ├─ 画面・アカウント・チーム・権限・ライブラリの目録・配布元の検索
   │
   ├─(接続 1)エージェント経由 …… 自宅や VPS で動かしている Minecraft サーバー
   │    エージェント = CraftShelf 02 の Python を流用(解析・保存先・ファイル操作)
   │    エージェントから外向きに WebSocket でつなぐ(利用者はポートを開けなくてよい)
   │
   └─(接続 2)Pterodactyl に直接 …… レンタルサーバーの利用者
        Client API を使う。API キーは暗号化して保存する
```

## 技術の選び方

| 部分 | 使うもの | 理由 |
|---|---|---|
| 画面とサーバー | TanStack Start(React・Vite・Nitro) | 型のそろった画面とサーバーの処理を 1 つのコードで書ける。Node のコンテナで動く |
| データベース | PostgreSQL + Drizzle ORM | 多人数の同時の読み書きに強い。移行は `drizzle/` の SQL として残す |
| 認証 | Better Auth | 二段階認証(`twoFactor`)・パスキー(`passkey`)・チームと権限(`organization`)・API キー(`apiKey`)をまかなう |
| 試すとき・テスト | PGlite | PostgreSQL を WebAssembly で動かす。`DATABASE_URL=pglite:<フォルダー>` |

## 決まりごと

- **データベースの変更は「足すだけ」**: 表・項目を消したり、名前や意味を変えたりしない。`npm run db:generate` で `drizzle/` に移行の SQL を足し、起動したときに流す。
- 本番のビルドでは `instance.ts` が 2 つの束(サーバーの関数 / サーバーのルートと起動時の処理)に別々に入る。データベース(`createDb`)とエージェントの列(`hub`)は `globalThis` でプロセスに 1 つにする(03.56.00 から。PGlite を 2 回開くと、互いの書き込みが見えない)。束ごとにクラスも別にできるので、`HttpError` は `instanceof` ではなく `isHttpError(e)`(名前と `status`)で見分ける(03.67.01 から)。独自のルート(`src/routes/api/**`)・REST API は、本文を読む前に権限(トークン)を確かめ、`readBody(request, 上限)` で上限付きで少しずつ読む。
- 認証の表(`src/server/db/auth-schema.ts`)は `npm run auth:schema` で作る。Better Auth の設定(プラグイン)を変えたら作り直し、続けて `npm run db:generate`。
- 名前ごとのログインの失敗(0.04.45 から。表 `login_failure`、`auth.ts` の `LOGIN_FAILS`): Better Auth の IP ごとの制限とは別に、メールアドレス・ユーザー名ごとに失敗を数え、15 分のあいだに 10 回失敗したら、その名前のパスワードでのログインを待たせる(1 分から倍々、15 分まで。待つあいだの試しは数えない)。締め出しではなく待たせるだけで、パスキー・パスワードの再設定は止めない。成功したら数を消す。
- サーバーだけで動く処理は `src/server/` に置き、画面からは `createServerFn` かサーバーのルート(`src/routes/api/`)を通して使う。認証の確認は、画面の `beforeLoad` だけでなく、サーバー側の処理ごとに必ず行う。
- セキュリティヘッダー(03.97.00 から。`src/server/security.ts`、Nitro のプラグイン `compress-plugin.ts` で全部の応答に付ける): CSP(スクリプトは自分のものと nonce の付いたものだけ・`frame-ancestors 'none'`・`connect-src 'self'`。画像は配布元のアイコンのため https も、style は React の style 属性のため `'unsafe-inline'`)・`X-Frame-Options: DENY`・`nosniff`・`Referrer-Policy: same-origin`、`/api/`・`/_serverFn/` は決めていなければ `Cache-Control: no-store`。ページの nonce は `src/router.tsx` がリクエストごとに作り、ルーターの `ssr.nonce`(TanStack が入れるスクリプトに付く)と CSP のヘッダーに同じ値を入れる。開発中(vite dev)は nonce を付けない。e2e は CSP で止められたもの(コンソールの警告)が無いかも確かめる。
- 利用者の IP は、Cloudflare Tunnel が付ける `cf-connecting-ip` を使う(`CLIENT_IP_HEADER`)。app のポートを外に出さない構成のときだけ信頼できる。

## チームと権限

- サーバー・ライブラリはチーム(Better Auth の organization)に属する。登録するとその人だけのチームが 1 つでき、オーナーになる。
- 役割(`src/lib/permissions.ts`):

| 役割 | できること |
|---|---|
| オーナー | すべて(チームの削除を含む)。作った人だけ |
| 管理者 | メンバーの招待・役割の変更・外す、サーバーの登録・設定・削除、起動と停止、Mod の操作 |
| 編集者 | サーバーの起動と停止、Mod・プラグインを入れる・外す・更新する |
| 閲覧者 | 見るだけ |

- サーバー側の処理では `requireTeam(auth, headers, { server: ["control"] })` のように、選んでいるチームでの権限を必ず確かめる(`src/server/guard.ts`)。権限を渡さなくても、いまもそのチームのメンバーかは必ず確かめる(Better Auth は外された人のセッションの `activeOrganizationId` を消さないので、`organizationHooks.afterRemoveMember` で消し、残っていても断る)。フォルダのサーバーの起動・停止の設定・フォルダをたどる・足す(パネルの PC でコマンドが動く)は、`server:*` に加えて `member:update`(役割だけが持つ。足し引きで配れない)を求める。
- 権限の種類(`statements`): Better Auth の `member`・`invitation`・`organization` などに加えて、`server`(create・update・delete・control)・`library`(edit)と、03.60.00 から `files`(edit。設定ファイル)・`audit`(read。操作の記録)・`storage`(manage。保存先)・`integrations`(manage。Discord への通知・CurseForge のキー)・`panel`(manage。版の切り替え・自動アップデート・利用状況の送信)。管理者・オーナーはすべて、編集者は `server:control`・`library:edit`、閲覧者は無し。利用状況・パネルのバックアップ・サーバーの割り当て・チームの既定などは `member:update`(管理者以上)のまま。
- メンバーごとの権限(03.60.00 から。v02 の `users.perms`): 表 `member_perm`(Better Auth の `member` ごと。外部キーでチームから外すと消え、ほかのチームには効かない)の `allow`・`deny`(`"server:control"` の形の JSON の配列)。できることは `permsOf(役割, { allow, deny, editorFiles })` = 役割の権限 + チームの「編集者にも設定ファイル」(`team_option.editor_files`。編集者だけの既定)+ allow − deny。足し引きできるのは `GRANTS`(`library:edit`・`server:*`・`files:edit`・`audit:read`・`storage:manage`・`integrations:manage`・`panel:manage`)だけ。`member`・`invitation`・`organization` は Better Auth が自分の処理(招待・役割の変更・チームの名前)で役割だけを見て確かめるので、足し引きさせない(役割で決まる)。オーナーは足し引きを見ない(減らせない)。`requireTeam` は Better Auth の `hasPermission` の代わりに `memberPerms`(役割・足し引き・チームの設定を 1 回で読む。`auth.appDb` を使う)で確かめ、API トークンもトークンの範囲に加えて、作った人の今の権限で確かめる。決めるのは `teams.setMemberGrants`(`member:update`・ログインしてから・オーナーと自分は不可。持たせるものの一覧を受け取り、役割より多いものを allow、少ないものを deny に覚える)。画面の `useCan` は `myPerms` を読み(読み終わるまでは役割で決める)、チームの画面の「メンバーごとの権限」で人ごとに決める。v02 の権限は `maybeImportV02Perms` が一度だけ `V02_PERMS` の表(storage → storage:manage・audit → audit:read・integrations → integrations:manage・system → panel:manage・users は対応なし)で allow に置き換える(結果は `/data/v03/import-v02-perms.json`。v03 で決めた人は上書きしない)。
- 招待はリンクで渡す(メールを送れるパネルでは、メールでも送る)。招待されたメールアドレスでログインした人だけが参加できる。
  - メールを送れるパネル(Resend・SMTP)では、確かめたメールアドレスでないと招待を見る・受ける・断ることができない(Better Auth の `requireEmailVerificationOnInvitation`。03.91.00 から自分用の版も)。自分用の版は、招待のページの「確認のメールを送る」で送る(最初の 1 人・招待を受けない人には送らない)。メールを送らないパネルでは確かめられないので、招待のリンクを作った画面で、本人だけに渡すよう知らせる。
- 無料の上限: 1 人が作れるチームは 5 つ、1 チームの人数は 20 人(`src/server/auth.ts` の `LIMITS`)。

## Pterodactyl に直接つなぐ

- チームがパネルの URL と Client API キー(`ptlc_…`)を登録し、パネルのサーバーを選んでチームのサーバーとして追加する(表 `ptero_connection`・`server`)。
- 証明書を確かめない(03.99.02 から。`ptero_connection.insecure`、v02 の `ptero_insecure`): 自分用の版だけ。自己署名の証明書の https のパネルに、`net.ts` の `lanInsecureFetch`(undici の `rejectUnauthorized: false`)でつなぐ(Wings の署名付き URL も同じ)。配布元からファイルを取ってくる `relay` は、いつもの fetch(確かめる)を使う(`pteroClient` の `verified`)。サービス版は設定があっても確かめ、設定もさせない(`pteroFetch`)。登録のときと、登録したパネルの行で切り替えられる(管理者以上)。v02 から取り込むときは、そのまま引き継ぐ。
- **API キーは AES-256-GCM で暗号化して保存する**(`src/server/secrets.ts`)。鍵は `BETTER_AUTH_SECRET` から HKDF で作り、行ごとの ID を一緒に渡して、ほかの行へ写し替えても読めないようにする。画面には最後の 4 文字だけを出す。
  - `BETTER_AUTH_SECRET` を変えると、保存したキーは読めなくなる(登録し直しになる)。鍵を入れ替えられるよう、保存する文字列の先頭に版(`v1:`)を付けている。
- **利用者が入力した URL へつなぐときは、必ず `safeFetch`(`src/server/net.ts`)を使う**。このアプリは家の LAN の中で動くので、LAN の中の機器(ルーター・NAS など)やクラウドのメタデータにつながれると危ない(SSRF)。
  - https だけ。URL にユーザー名・パスワードは付けられない。転送(リダイレクト)は追わない。
  - IP アドレスで書いたものも、名前を引いた結果も、公開されたアドレスかを確かめる。名前はつなぐたびに引き直して確かめるので、あとから向き先を LAN の中へ変えられても防げる。
- 権限: パネルの登録とサーバーの追加は `server: ["create"]`、削除は `server: ["delete"]`、起動と停止は `server: ["control"]`、見るのはチームのメンバー全員。
- どの処理も、選んでいるチームの ID で絞って読み書きする。ほかのチームのものは、ID を知っていても「見つからない」(404)になる。
- 02 にあった「証明書を検証しない」は付けない(多くの人のキーを預かるため)。管理者キーで全サーバーを取る `type=admin-all` も、いまは使わない。
- 無料の上限: パネルは 1 チーム 5 つ、サーバーの台数に上限は無い(03.72.00 から。`SERVER_LIMITS` はパネルの数だけ)。

## Mod・プラグイン

- サーバーごとに種類(`src/lib/platforms.ts`)と Minecraft のバージョンを決める(表 `server_profile`)。種類で置き場所(`plugins/` か `mods/`)と、Modrinth で絞り込む条件が決まる。
- **ファイルはこのアプリを通さない**。Pterodactyl の `files/pull` で、Wings に Modrinth の CDN から直接取り込ませる。取り込ませる URL は `https://cdn.modrinth.com/` のものだけ、ファイル名は安全な `.jar` だけにする。
  - パネルが取り込みを断ったとき(設定で URL からの取り込みが止められているなど。HTTP 4xx)は、このアプリが同じ URL から一時ファイルに少しずつ取ってきて(取得先と転送は `PULL_HOSTS` だけ・300 MB まで)、アップロードで送る(`ptero.ts` の `pull`。サーバー本体の jar の入れ替えも同じ)。配布元の記録(Modrinth の sha512)があれば送る前に確かめ、合わなければ送らない。断られたことはパネル(URL とキー)ごとに 1 時間覚え、そのあいだは取り込みを頼まない(「読み直す」で忘れる)。
- このアプリで入れたものは表 `installed_mod` に記録する(配布元・プロジェクト・版)。同じプロジェクトを入れ直すと、新しい版を取り込んでから古いファイルを消す(= 更新)。
- 外すのは、いまフォルダーにある `.jar` だけ。フォルダーをまたぐ名前(`/`・`\`・`..`)は断る。
- 権限: 種類の設定は `server: ["update"]`、入れる・外す・更新は `library: ["edit"]`、見る・探すのはメンバー全員。
- **入れる版**(03.73.00 から、サーバーの Minecraft バージョンに合わせる): 版を選ばずに入れる全部の道(入れる・更新・セットでそろえる・すべて更新・自動更新・予約・前提)は、`library.ts` の `latestOrSaved`(更新の確かめは配布元だけの `latestFile`)で、**そのサーバーの Minecraft に対応する最新の版**を選ぶ。最新が対応外なら 1 つ前の対応する版…と遡る(`addon-versions.ts` の `bestOf`)。配布元の版は Minecraft のバージョンでは絞らずに全部取り(`modrinth.rows` / `curseforge.rows` / `spiget.latestFile`)、それぞれに対応の印 `support`(`supportOf`)を付ける: **ok** = 対応する Minecraft の一覧にある(Modrinth・CurseForge は細かい番号まで一致)/ **no** = 一覧があるのに無い / **unknown** = 一覧が空・サーバーのバージョンが決まっていない。SpigotMC は「試した版」(`testedVersions`)しか持たないので粗く見る(1.20 は 1.20.x を含む。全部より古いサーバーだけ no、ほかの外れは unknown)。ライブラリで手で決めた「対応 MC」がサーバーのバージョンを含めば、全部 ok(配布元の情報が古いとき)。選ぶのは、受け取る版(`channel`)のとおり、ok のもの(無ければ unknown のもの。**no は選ばない**)のうちいちばん新しいもの。いちばん新しい版から 3 日以内に作りの違う版(Paper 向けと Bukkit 向けなど)が出ていれば、種類の `loaders` の前のほう(Paper のサーバーなら paper)に合うものを選ぶ(`pickVersion`)。それより古い版には戻らない(作者が印を付けなくなっただけのことがあるため)。
- **配布元と保存した版を合わせる**(`mergedRows`): 配布元の版に、ライブラリに保存した版(`library_file.upstream_version_id`)を合わせる(同じ版は 1 行で `stored` が付く。配布元に無い保存した版は、公開日が分からないので日付なしで配布元の版のあとに並べ、対応は jar の中の対応 MC で粗く見る)。配布元につながらない・合う版が無いときは、保存した版のうち対応するもの(対応不明を含む)を使う(保存先から送る)。どちらも無ければ「入れられません」(理由に、その配布元の版が対応する最新の Minecraft を添える。`noFitReason`)。配布元の版は `LATEST_MEMO` と同じ 5 分の記憶(`upstreamRows` の memo。チーム・配布元・プロジェクト・サーバーの種類・Minecraft バージョン・動く作りごとにキーを分け、入れる・更新を止める・止めるのをやめるあとは `forgetLatest` で捨てる)。版を選ばずに入れるときは記憶を使わない。
- **版の一覧**(`library.versions` = server function `modVersions` = REST `GET /servers/:id/versions`): 配布元と保存した版を合わせた全部(新しい順に 100 個まで。合う最新版は必ず入れる)。各版に `support`(ok / no / unknown)・`upstream`(配布元の版か)・`saved`(ライブラリに保存してあるか)・`suggested`(版を選ばずに入れるとき選ばれる版)・`mcVersions`・`type`(release / beta / alpha)を付ける。`install` に `versionId` を渡すと、その一覧にある版だけを受け付け、**`support` が no の版は `unsupported: true` のときだけ**(画面は確認を出す)入れる。合う最新版でなければ `server_hold` に入れる。探す(`library.search`)の各行にも `support` を付け、合うものを先、合わないもの・SpigotMC のように分からないものをあとに並べる(Modrinth・CurseForge はバージョンで絞った検索に、絞らない検索を足す)。

## ライブラリ(チームの目録)

- チームで使う Mod・プラグインの一覧(表 `library_item`)。ふだんは**ファイルを持たず**、配布元のプロジェクトだけを記録する(03.61.00 から、自分用の版は配布元のファイルを保存先に保存することもできる。下の「配布元のファイルの保存」)。サーバーに入れたものは自動で載る。
- 画面(トップ)はアドオンの管理(03.68.00 から v02 と同じ形)。どのサーバーに入っているかは出さず(サーバーの画面で見る)、行は「版 · N バージョン · 大きさ · 日付」(`catalog` の `version` = 保存したいちばん新しい版、無ければ入っている版・`files`・`size` = 保存した版の合計)。行を押すと右のシート(配布元 / 共有 / 保存しているバージョン / 前提 / 変更内容 / 情報。開いているものは `?item=`)。サーバーに入れるのは、シートの ⋯ か一覧で選んだときの「入れる」で、入れる先を選ぶ。足す(配布元で探す・URL・アップロード)は全体の枠の「＋ 追加」のシートと、画面のドラッグ&ドロップの欄。見出しの右の保存先の印は `catalog.storage`(自分用の版だけ)。ホーム(`/home`)は v02 のダッシュボード。画面の決まりは `docs/UI.md`。
- 足すのは `library: ["edit"]`(編集者以上)。種類(`project_type`、`ITEM_TYPES`)はプラグイン・Mod と、03.58.00 からデータパック・リソースパック・シェーダー・Modパック(v02 と同じ)。外してもサーバーのファイルは消さない。無料の上限は 1 チーム 500 件(`LIBRARY_LIMITS`)。
- データパック(03.58.00 から): ワールドのあるサーバー(プロキシ以外、`kindsOf`)の `<level-name>/datapacks/`(`server.properties` を `worldOf` で読む)に .zip を置く。サーバーにあるファイルの種類は拡張子で決める(.jar = サーバーの種類のフォルダ、.zip = datapacks。`fileProfile`)。入れる・更新・無効・外す・元に戻す・配布元を探す・そろえる・セット・更新の確認は、どれも `Profile.kind = "datapack"` で同じ処理を通る(Modrinth は作り `datapack` の版だけ、CurseForge は分類 6945)。どの種類として入れるかは、`kind` → サーバーに入っているファイル → ライブラリの種類の順に決める(`targetProfile`)。データパックの前提は配布元に問い合わせない。
- Mod とプラグインの両方を入れられるサーバー(0.04.52 から。Mohist・Youer・Arclight・Banner): サーバーの種類 `forge_bukkit`・`neoforge_bukkit`・`fabric_bukkit`(`PLATFORMS` の `plugins` = プラグインを探すときの種類 `paper`、`pluginSideOf`)。Mod は mods/、プラグインは plugins/。プラグインの側は `Profile.kind = "plugin"`(`platform` はプラグインの側の種類、`base` はサーバーの種類。`profileFor(p, "plugin")`)で、Paper のサーバーと同じ処理を通る。入れたファイルの置き場所は `installed_mod.kind`・`server_change.kind`(`"plugin"` か `""`)に残し、記録の無いファイルは plugins/ にあるかで決める(`placeIn`)。同じファイル名を mods/ と plugins/ の両方に置くことは考えない(記録はサーバーとファイル名で 1 つ)。
- リソースパック・シェーダーはクライアントで使うので、サーバーには入れない(v02 と同じ)。ライブラリで持ち、版の一覧から配布元の CDN のファイルをダウンロードできる(アップロードしたものは保存先から・共有リンクも)。アップロードは .zip・.mrpack も受け付け、中身(pack.mcmeta と data/ か assets/・shaders/・modrinth.index.json・manifest.json)で種類を決める(`analyzePack`)。
- Modパック(03.58.00 から): アイテムとして持ち、`modpackService.fromItem` が受け取る版のとおりのいちばん新しい版(配布元の CDN から、転送は CDN の中だけ・100 MB まで)か、アップロードしたいちばん新しいファイルを読んで、`import` と同じくセットを作る。サーバーを選ぶと overrides を書き込み(`server: ["update"]`)、セットも入れる。使った版は `library_item.pack` に覚え、`refreshInfo` がいちばん新しい版を取り直して、使った版より新しければ一度だけ「新しい版」の種類で知らせる。
- タグ(表 `library_tag`、チームの中で共有。付け外しは `library: ["edit"]`、1 つ 30 文字・1 件に 20 個まで)とお気に入り(表 `library_favorite`、利用者ごと。閲覧者もできる。一覧の上に並べる)。
- 一覧の絞り込み(名前・種類・配布元・タグ)と並べ替え(名前・追加日)は画面の中だけで行う。「更新あり」は押したときだけ `outdated`(画面は古い版のサーバーも返す `outdatedServers`)が配布元に問い合わせる(サーバーの種類とバージョンごとに 1 回。更新を止めたもの・割り当てのないサーバーは見ない)。まとめて操作(タグ・セットに足す・サーバーに入れる・外す)は、選んだものに 1 件ずつ同じ処理を呼ぶ(タグだけは 1 回で付ける)。
- 認証の問い合わせを繰り返さない(03.71.03 から。守りは変えない): `requireTeam` は 1 回の呼び出しで、セッション・ユーザー・メンバー(`memberAccess` = 役割・メンバーごとの足し引き・チームの設定)を読み、`role` と `perms` も返す。続く処理は、これを使い回す(`serverScope` は `who.role` を使い役割を読み直さない・`holds(who, 権限)` はデータベースを読まずに権限を確かめる・お知らせは `events.feed` で認証 1 回・`files.access`・`shares`・`myPerms` も同じ)。メンバーかどうか・役割・権限・API トークンの範囲は、どの呼び出しでも毎回データベースで確かめる(覚えない)。Better Auth の `session.cookieCache` は使わない: 登録・招待を受けた直後に、データベースで決めた選んでいるチームが Cookie の記憶に入らず、30 秒のあいだ「チームを選んでください」になるため。`getAppState` は見た目・背景・ウィジェットの並びを `prefs.appState` で 1 回(背景画像の中身は読まず、あるかだけ)で読む。
- 圧縮と英訳辞書(03.71.02 から。機能は変えない): 静的ファイル(JS・CSS)は、ビルドのときに gzip・brotli にして(`vite.config.ts` の Nitro の `compressPublicAssets`)、Accept-Encoding に合わせて Nitro が配る。動的な応答(server function の JSON・API)は Nitro のプラグイン `src/server/compress-plugin.ts` が `nitroApp.fetch` を包み、`gzipResponse`(`src/server/compress.ts`)で gzip にする。圧縮しないもの: 1 KB 未満・すでに Content-Encoding があるもの(リバースプロキシが圧縮している・事前に圧縮した静的ファイル。二重にしない)・JSON・テキスト・XML・SVG 以外(画像・zip・tar.gz・jar)・ダウンロード(Content-Disposition)・Range・206・HEAD・ストリームで描く HTML と SSE(Content-Length・Range・流れを壊さない)。英訳辞書(`src/lib/i18n-en.ts`。約 300 KB)は英語のときだけ `import()` で別のファイルとして読み込む(`loadEnglish`。英語の画面は起動の早い段階で取りに行く。読み込む前の `translate` は何も訳さない)。辞書を静的に import してはいけない(`tests/i18n.test.ts` が確かめる)。
- 重複した問い合わせを減らす仕組み(03.71.01 から。機能は変えない): 画面は `src/lib/shared.ts` の `shared(キー, 読み込み, 覚える長さ)` で、同じ問い合わせを 1 つにまとめる(同時の呼び出し・覚える長さのあいだの呼び出しは同じ結果。ブラウザの中だけで、サーバーでの描画では覚えない = 利用者・チームをまたがない)。GET 以外の通信(変更・ログイン・ログアウト・チームの切り替え)と「読み直す」(`router.invalidate`)で全部捨てる。使うのは、ログイン状態(`loadAppState`、30 秒)・サーバーの一覧・各サーバーの状態(一覧の 15 秒ごとの読み込みとメニューの点で共有)・自分の権限(`useCan`)・ライブラリの件数と保存先の印(`librarySummary`。一覧の全部を返す `libraryCatalog` は、一覧の画面と「＋ 追加」のシートだけが読む)。選んでいるチームが分かる前(`useTeamKey` が null)は、チームごとの読み込みを始めない。サーバー側では、配布元の「いちばん新しい版」(`latestChecked`。チーム・配布元・プロジェクト・サーバーの種類とバージョンの組ごと、`LATEST_MEMO.ms` = 5 分)と、サーバー本体のバージョン・ビルドの一覧(`SOFTWARE_MEMO.ms` = 5 分)を覚え、`outdatedServers` と `updatesOf` が同じ組を何度も問い合わせない(入れる版を選ぶときは覚えたものを使わない。入れる・更新・更新を止める・セットの版の固定・セットの結び付け・受け取る版・ライブラリの情報・配布元の付け替え・CurseForge のキーのあとは `forgetLatest` で捨てる。「今すぐ確認」は `fresh` で捨ててから問い合わせる)。権限の確かめ(`requireTeam`・`memberPerms`)は覚えない。
- 前提の確かめ(03.56.00 から。`modTools.missingOf` をセット・ライブラリ・サーバーで共有): 前提は、配布元の必須(Modrinth・CurseForge の、そのサーバーに入るいちばん新しい版の `deps`)と、手で決めた前提(表 `library_dep`、アイテム → 前提のアイテム。配布元が前提を知らない SpigotMC・アップロードしたものにも使える。`linkDep` は `library: ["edit"]`)。ライブラリの「前提が足りない」(`missingDeps`)は押したときだけ配布元に問い合わせ、アイテムの「詳しく」(`missingDeps(itemId)`)とサーバーの画面(`serverDeps`、開いたとき)は自動で確かめる。足りないものは `install` でそのサーバーに入れる。無効にしたものは入っていないものとみなす。サーバーの確かめ(`depsReport`)は、配布元の答えを入っている版ごとに `DEPS_MEMO_MS`(1 日)このプロセスの中で覚え、同じ版なら問い合わせない(03.62.01 から)。
- 配布元の変更内容(`itemVersions`・`itemChangelog`): Modrinth は `/project/<ID>/version`(30 個)と `/version/<ID>` の `changelog`(Markdown の文のまま)、CurseForge は `/files` と `/files/<ID>/changelog`(HTML を `html-text.ts` で文字にする)、SpigotMC は版ごとの変更内容が無いので、更新のお知らせ(`/resources/<ID>/updates`、base64 の HTML を文字にする)を版の代わりにする。画面ではいつも文字として出す(HTML として描かない)。
- アイテムの情報を直す(`editItem`・`relinkItem`、`member: ["update"]`): 種類・動く作り(`library_item.loaders`)・対応 MC(`mc_versions`)・受け取る版(`channel`)。どれも "" = 直していない。動く作りを直すと、配布元に問い合わせるときの loaders にそれを使い、対応 MC がサーバーのバージョンを含むなら MC のバージョンでは絞らない(`pickOf`)。付け替えは URL で別のプロジェクトにし、チームのサーバーの `installed_mod`・`server_hold` の配布元と ID も付け替える(次の更新で新しいプロジェクトの版に入れ替わる)。アップロードしたものにも付けられる(0.04.41 から。アップロードした版のファイル `library_file` はそのまま残し、サーバーに入っているアップロードの版は次の更新で配布元の版に入れ替わる。ハッシュでの版の照合はしない)。名前(0.04.39 から)を変えると `library_item.title_set` を立て、配布元から読み直しても(`remember`)名前を上書きしない。空にすると立てた印を消し、次に読み直したときに配布元の名前に戻る(付け替えでも消す)。同じ名前のアイテムをまとめることはしない(v02 の「名前の変更でまとめる」は作らない)。
- 対応 MC(`library_item.upstream_mc`・`info_at`): 1 分ごとの `refreshInfo` が、取ってから 1 日たったものを 50 件ずつ取り直す(Modrinth は `/projects` の `game_versions`、CurseForge は `latestFilesIndexes`、SpigotMC は `testedVersions`、アップロードは jar から読んだもの。スナップショットは除く)。一覧は直したもの、無ければこれを出し、MC のバージョンで絞り込める(1.20 は 1.20.x を含む)。
- 受け取る版(`channel`): release = 正式版だけ(正式版が無いものだけベータ)/ all = ベータ・アルファも含めていちばん新しいもの。チームの既定は `team_option.channel`(管理者以上)、アイテムごとに変えられる。v02 の `stable_only`・`item_sources.channel` は `maybeImportV02Channels` で一度だけ引き継ぐ。
- URL から足す(`addFromUrl`): Modrinth(slug でも)・SpigotMC・CurseForge(slug を `/mods/search?slug=` で ID に)・Hangar(`hangar.papermc.io/<作者>/<slug>` の slug を `/projects/<slug>` で数字の ID に)のページの URL を読む(`parseSourceUrl`)。
- v02 からの取り込み(`maybeImportV02Library`、結果は `/data/v03/import-v02-library.json`): v02 から移った自分用の版で一度だけ。配布元が Modrinth(ID が 8 文字)とわかるプラグイン・Mod と、SpigotMC(数字の ID)とわかるプラグインだけを載せ、v02 のセットも作る(版の固定は、03.59.00 から `maybeImportV02Pins` が一度だけ引き継ぐ。下の「セット」)。03.58.00 からはデータパック・リソースパック・シェーダー・Modパックも取り込む。それより前に取り込んだパネルでは `maybeImportV02Kinds` が一度だけ、その種類だけを取り込み(v02 の保存先は前に登録したものを使う)、取り込み済みの同じ名前のセットに足す(結果は `/data/v03/import-v02-kinds.json`。ライブラリと一緒に取り込んだときは印だけを置く)。

## セット

- ライブラリから選んだものの組み合わせ(表 `addon_set`・`addon_set_item`。中身はライブラリの項目を指すだけ。ライブラリから外すとセットからも外れる)。
- 「サーバーに入れる」(`apply`)は、サーバーの種類(プラグイン / Mod)に合うもので、このアプリで入れた記録(`installed_mod`)に無いものだけを入れる。種類の合わないものは入れない。1 件ずつ結果(入れた・入っている・入れない・入れられない)を返し、失敗しても残りは続ける。入れる処理はライブラリと同じ(`modTools` の `installInto`)。
- 権限: 作る・中身を変える・入れるのは `library: ["edit"]`、見るのはメンバー全員。無料の上限は 1 チーム 50 個・1 セット 200 件(`SET_LIMITS`)。
- サーバーに結び付けるセットは 1 台に 1 つ(表 `server_set`)。「そろえる」(`sync`)は `apply` と同じく種類の合うものだけを扱い、足りないものを入れ、入っているもの(`installed_mod`)に新しい版(`latestFile` の版が記録と違う)があれば入れ直す(= 更新。古いファイルは消す)。セットに無いものは外さない。
- 「更新を止める」(表 `server_hold`、サーバー × 配布元 × ID)。そろえる・予約・更新の確認では、止めたものを新しい版にしない(画面の「更新」は、その場の操作なので止めない)。
- 版の固定(03.59.00 から。v02 の `set_items.version_id`): `addon_set_item.version_id`(配布元の版の ID・アップロードしたものはファイルの ID)と `version_number`(表示用)。null はいつもサーバーに合う新しい版。`pin`(`library: ["edit"]`)は配布元に版があることを確かめて保存する(SpigotMC は前の版を取れないので固定できない)。`applyTo` は固定したものを、`versionsOf` にその版があれば `fileById` で入れ、無ければ「合わないので飛ばしました」(`pinned: true`。まとめ・通知にも載せる)。自動更新・まとめて最新・予約の update(`updateInstalled`)は、結び付けたセットの固定(`modTools.pinsOf`)を使い、更新の確認(`updatesOf`)は固定したものを見ない。「更新を止める」はサーバーごとに今の版のままにするもので、固定より先に効く(止めたもの・無効にしたもの・`add` で入っているものは、固定した版にしない)。ほかのサーバーにそろえる(`copy`)は、そろえる元の版を使うので固定を見ない。v02 の固定は `maybeImportV02Pins` が一度だけ、Modrinth はファイルの SHA-1(`/version_files` にまとめて 1 回)・CurseForge はファイルの名前(新しい 30 件の中)・アップロードしたものは SHA-256 で取り込んだファイルに対応させ、取れないものは「固定を引き継げなかったもの」として結果(`/data/v03/import-v02-pins.json`)に出す。v03 で固定を決め直したものは上書きしない。
- サーバーの比較(`/compare`): `catalog` の `installs` だけで表を作る(サーバーには問い合わせない)。版を選ぶときは、サーバーの画面と同じ版の一覧(`versions`。上の「版の一覧」)を、画面共通の部品 `VersionPicker` / `VersionChooser`(`src/lib/version-picker.tsx`)で出す。
- 種類(プラグイン・Mod): Modrinth は、Fabric などにも対応したプラグインを `project_type: "mod"` と返すので、ライブラリに足すときは探したときの種類、入れたときは入れたサーバーの種類で決める。
- ライブラリに足すときの検索(「＋ 追加」→「探す」、`library-add.tsx` の `AddFromSource`、`searchCatalog`): 0.04.47 から、種類(Mod・プラグイン・データパック・リソースパック・シェーダー・Modパック)を丸いボタンで選び、その種類を探せる配布元だけを出す(SpigotMC・Hangar はプラグインだけ)。開いたとき・種類・配布元・絞り込みを変えたときに探し直す(前の答えが遅れて来ても上書きしない)。結果には作者とダウンロード数も出す。0.04.48 から、絞り込みはプラグイン・Mod が動くサーバーの種類、シェーダーが動く仕組み(`SHADER_LOADERS` = Iris・OptiFine・Canvas。Modrinth の categories。Modrinth だけ)、MC のバージョン(候補はライブラリのアイテムの対応 MC の新しい 20 個。Enter か欄を離れたときに決める)。「条件を消す」でまとめて外す。
- 「前の版に戻す」: `installInto` が更新で入れ替えた版を表 `install_history` に残す(1 つにつき 10 件)。`rollback` はいちばん新しい前の版を `fileById`(Modrinth は `/version/<ID>`、CurseForge は `/files/<ID>`、アップロードは版の行)で取り直して入れ、使った記録と戻す前の版の記録を消し、`server_hold` を付ける。SpigotMC は古い版を取ってこられないので戻せない。
- 前提: Modrinth の版の `dependencies` のうち `required` のもの(CurseForge は `relationType: 3`、Hangar は `pluginDependencies` の `required`)を `FileChoice.deps` で返し、同じ配布元から、`installInto` がまだ入っていないものを入れる(2 段まで。入れられなくても本体はそのまま)。
- 手で置いた jar の前提不足(`unmetOf`。03.69.04 でプラグイン、03.77.00 で Mod も): jar の説明ファイルを 1 回だけ読み(`jarMeta`。場所と大きさが同じなら覚えた結果を使う)、必須の前提(plugin.yml の `depend`・paper-plugin.yml の必須・fabric.mod.json / quilt.mod.json の `depends`〔quilt の optional・クライアントだけの Mod は除く〕・mods.toml の `mandatory = true` / `type = "required"`〔`side = "CLIENT"` は除く〕)を、入っている jar(無効にしたものを除く)全部の「提供する名前」(自分の id・`provides`・jar の中の jar〔`META-INF/jars/`・`jarjar/`。Fabric API の部品など。2 段まで〕の id)と突き合わせる。minecraft・java・fabricloader・forge・neoforge・fml・javafml・lowcodefml・mixinextras は前提にしない(`BUILT_IN`)。recommends・suggests・breaks・conflicts は見ない。Mod の前提に版の範囲(fabric.mod.json の depends の値・quilt.mod.json の `versions`・mods.toml の `versionRange`)があれば、提供する版(fabric.mod.json・quilt.mod.json の `version`、mods.toml の `[[mods]]` の `version`〔`${file.jarVersion}` は MANIFEST.MF の `Implementation-Version`〕。provides は Mod の版)が満たすかも見て、満たさなければ「版が合わない」として `need`(範囲)・`have`(入っている版)を付けて出す(「入れる」は付けない)。範囲の読み方は `dep-range.ts`(Fabric・Quilt の `*`・`>=`・`>`・`<`・`<=`・`=`・`~`・`^`・`1.20.x`、空白区切りは全部・並びはどれか。版だけは Fabric が「その版」、Quilt・Maven が「その版以上」。Maven の `[1.0,2.0)`・`[1.0,)`・`(,2.0]`・`[1.20.1]`、カンマでつないだ組はどれか。版は桁ごとに数で比べ、`-beta.2` などは正式版より前・`+` のあとは見ない・`1.20.1-47.2.0` の `-` のあとの数は番号の続き)。版・範囲が読めなければ満たすとみなす(誤って出さないため)。プラグインの前提は版を見ない(あるかだけ)。Fabric API の jar の中の jar を読めなかったときは、fabric-api が入っていれば fabric-api-base・fabric-*-v1 を入っている(版も合う)とみなす。jar が 100 個を超えるときは Mod の前提を確かめない(全部を読めず、誤って出すので)。Mod の前提の id が Modrinth の slug と同じ Mod なら `install` を付けて「入れる」を出す(10 分覚える)。
- 「セットに無いものを外す」(`sync` の `removeExtra`)は、`installed_mod` の記録があるもの(このアプリで入れたもの)のうち、セットに無いものだけを外す。手で置いたファイルは記録が無いので触らない。予約では外さない(気づかないうちに消えないように)。
- そろえ方(03.55.00 から、「ほかのサーバーにそろえる」と同じ 3 通り): `sync` の `how` が `update`(`applyTo` の `update`。入っているものだけ新しい版に)/ `add`(既定。足りないものも入れる)/ `mirror`(さらにセットに無いものを外す = 前の `removeExtra: true`)。画面ではそろえる元に、結び付けたセットかほかのサーバー(`copy`)を選ぶ。
- セットの前提(`missingDeps`、03.55.00 から): セットの Modrinth・CurseForge のもののうち、選んだサーバーの種類に合うものの `latestFile` の `deps` を見て、セットに無いものを、使うものの名前と一緒に返す。`addDeps`(`library: ["edit"]`)はライブラリに載せて(種類は選んだサーバーの種類)セットに足す。
- まとめて最新にする(`updateServers`、03.55.00 から。サーバーの一覧): 選んだサーバー(空なら割り当てで使えるすべて)の入っているものを `applyTo`(`sync`)で新しい版にする(自動更新と同じ `updateInstalled`)。変えたもの・失敗したものだけを返し、記録する。

- **SpigotMC**(`src/server/spiget.ts`): Spiget(SpigotMC の公開 API)で探し、Pterodactyl に `https://api.spiget.org/v2/resources/<数字の ID>/download`(Spiget の CDN へ転送される)を取り込ませる。URL はこちらで組み立てるものだけ。SpigotMC の外のサイトで配っているもの(external)・有料のもの(premium)・プラグインではないカテゴリー(Standalone・Web・DataPack)は扱わない。
  - 動くサーバーはカテゴリーで決める(`spigetFits`): サーバー用 → Paper・Purpur・Spigot、プロキシ用 → BungeeCord、Universal → 両方。Folia・Velocity は見分けられないので入れない。Minecraft のバージョンでは絞らない(SpigotMC の対応バージョンは作者の自己申告で粗いため)。版はいちばん新しいものだけ(古い版は Spiget から取り込めない)。
  - ファイルの名前は、名前と版から安全な文字だけで作る(作れなければ `spigot-<ID>.jar`)。
- **Hangar**(PaperMC のプラグインの配布元。`src/server/hangar.ts`、03.95.00 から): 公開 API `https://hangar.papermc.io/api/v1`(キー無し)で探し、版の `downloads.<作り>.downloadUrl`(Hangar の CDN `hangarcdn.papermc.io`。転送なし)を Pterodactyl に取り込ませる。`externalUrl` しかない版(Hangar の外で配っているもの)は扱わない。プロジェクトの ID は数字(`library_item.project_id`)、`slug` は `<作者>/<slug>`(ページの URL に使う)。
  - 動くサーバーは版の作り(platform)で決める(`hangarPlatform`): PAPER → Paper・Purpur、VELOCITY → Velocity、WATERFALL → BungeeCord / Waterfall。Spigot(Paper の API が無い)・Folia(Hangar に対応の印が無い)には入れない。版の一覧(`rows`)は、その作りの新しい 25 個・チャンネル Release の 25 個・(Paper 向けは)サーバーの MC の 25 個(`platformVersion`)を合わせる(スナップショットばかり出すものでも正式版が見つかるように。5 分の記憶は他の配布元と同じ `upstreamRows` の memo)。 Velocity・Waterfall のサーバーでは、Hangar の版は作りで絞ってあるので「対応」と出す(プロキシは Minecraft の版を持たない)。
  - 対応 MC は PAPER の `platformDependencies`(細かい番号まで。Modrinth と同じく一覧にあれば ok)。プロキシの `platformDependencies` はプロキシの版なので使わず、対応は「不明」にする。受け取る版は、チャンネルの名前が Release・Stable なら正式版、Alpha を含めばアルファ、ほか(Snapshot・Beta など)はベータ。
  - 前提は、その作りの `pluginDependencies` のうち `required` で Hangar の `projectId` のあるものだけ(Hangar の外のものは入れない)。Modrinth・CurseForge と同じく `installInto` が入れる。
  - 版ごとに同じ名前のファイル(`SkinsRestorer.jar` など)は、版を足した名前にする(同じ名前だと、更新で前の版を消せず履歴にも残らないため)。決まった版(`fileById`)は `/versions/<ID>` から、入れるサーバーの種類の作りのファイルを選ぶ。変更内容は版の `description`(Markdown)を版の一覧に入れて返す。
- 配布元は `installed_mod`・`library_item` の `source`(`modrinth` / `spigot` / `curseforge` / `hangar`)で分け、同じものかは「配布元 + ID」で判断する(`src/lib/sources.ts`)。
- **CurseForge**(`src/server/curseforge.ts`、自分用の版だけ): チームが設定した利用者の API キー(表 `team_curseforge`、`seal`)で使う。サービス版では使わない(CurseForge の規約で、サービスとして使うには別の取り決めが要るため)。分類はプラグイン = 5・Mod = 6、作りは `modLoaderType`(Forge 1・Fabric 4・Quilt 5・NeoForge 6)。取り込ませるのは `downloadUrl` が forgecdn.net のものだけで、作者が外部からのダウンロードを許していないもの(`allowModDistribution: false`・`downloadUrl` が無い)は扱わない。

## 操作の記録と通知

設定では「操作の記録」(`/activity`)と「Discord への通知」(`/activity?s=notify`)を別の項目に分けている(03.89.00 から)。

- 操作の記録(表 `audit_log`。`src/server/events.ts` の `record`)。各サービスの、変える操作の最後に記録する(だれが・何を・どのサーバーに・詳しい内容)。予約で動いたものは user_id が null。見られるのは `member: ["update"]`(管理者以上)。画面では操作・対象・詳しく・人の名前で探せる(`list` の `q`、ILIKE。`%`・`_` はそのままの文字)。
- ログイン・アカウントの操作(03.98.00 から。`auth.ts` の Better Auth の `hooks`): ログイン(パスワード・ユーザー名・パスキー・二段階認証の確かめ。IP 付き)・ログインに失敗(メールアドレスかユーザー名と IP。いる人ならその人の最初のチーム、いない人は自分用の版だけそのチームに)・ログアウト・パスワードを変える・メンバーを招待・役割を変える・外すを、種類 `account` で `audit_log` に直接書く(`EVENT_KINDS` に入れない: Discord には送らず、お知らせ(ベル)にも出さない。操作の記録の画面には出る)。書けなくてもログインなどは止めない。
- 古い記録を消す(03.99.00 から。`events.prune`): チームごとに新しい `AUDIT_KEEP`(2 万件。v02 の `prune_audit` と同じ)だけ残す。`startup.ts` が起動の 30 秒あとと 1 時間ごとに呼ぶ。
- Discord への通知(表 `team_notify`)。Webhook の URL は `seal` で暗号化して保存し、`https://discord.com/api/webhooks/…`(discordapp.com・ptb・canary を含む)だけを受け付ける。記録の種類(`EVENT_KINDS`: changes・sets・schedule・power・admin・updates・auto・errors・backup・panel)のうち、選んだものだけを送る。記録は 1 つの種類(`kind`)で残し、ほかにも当てはまる種類は `also` で渡す(自動更新・予約で入れた → auto、失敗 → errors、バックアップ → backup。前からの種類を選んだチームにも、前と同じように届く)。`allowed_mentions` を空にしてメンションさせない。送れなくても、もとの操作は失敗させない。
- 通知の設定の画面(0.04.46 から): 開いたときに Webhook の URL へ GET して(5 秒まで。URL は `WEBHOOK` の正規表現の Discord のものだけを保存している)、Discord が返す Webhook の名前とチャンネルの ID を出す。チャンネルの名前は Webhook の API では取れない。つながらなければ「つながりません」と出す。

- 新しい版の見回り(`setService.runUpdateChecks`、1 分ごと): 前に確かめてから 1 日(`UPDATE_CHECK_EVERY`)たったサーバーを 1 回に 2 台まで、`update_checked_at` を条件付きで書き換えてから確かめる(配布元へは入っているもの 1 つにつき 1 回。自動更新を入れたサーバーは見ない)。見つけた行を `server.update_notice` に残し、前に知らせていない行だけを `updates` で記録する。
- パネルの新しい版(自分用の版、`startup.ts`): 6 時間ごとに GitHub のリリースを見て、いまより新しい版があれば `events.announcePanel` ですべてのチームに `panel` で記録する(同じ版は 1 度だけ)。
- お知らせ(ベル)の既読は、利用者 × チームごとに表 `notice_seen` に残す(どの端末でも同じ。先へ進めるだけ)。
- ファイル比較(`/compare/files`、`files.configs`): v02 と同じ場所(一番上・plugins は 3 段・config は 4 段・mods/config は 3 段)から、開ける設定ファイルを 1 台 400 個まで集める。一覧では中身を読まず大きさで見る。開いたら全部を読み、行の差分(`src/lib/diff.ts`、Myers の方法)で基準にそろえて並べる。写すのは `files.save`(履歴に残る)。行の操作と直接の書き換えは、画面の中だけの「元に戻す・やり直す」(Ctrl+Z・Ctrl+Y・Ctrl+Shift+Z とボタン。続けて打った文字は 1 回で戻す。100 回まで)で戻せる。

- サーバーの割り当て(表 `member_server_limit`・`member_server`): `member_server_limit` に行がある閲覧者・編集者は、`member_server` のサーバーだけを使える。確かめるのは `serverOf(deps, who, id)`(`who` は `requireTeam` の結果。チームの ID だけを渡すのは予約などの人でない操作だけ)と `needServerAccess`、一覧は `serverScope` で絞る。管理者・オーナーは制限しない。

- サーバー本体(`software.ts`、表 `server_software`): 今のビルドは「入れ替えた記録(jar の大きさが同じなら)→ version_history.json → jar の名前」の順に読む。入れ替えは、今の jar を `<jar>.craftshelf-old-<数字>` に名前を変えてから、同じ名前で配布元(`BUILD_HOSTS` の公式の取得先だけ)から取り込ませる。取り込めなければ名前を戻す。残した jar は `server_software.old_jars` に新しい順で 5 つまで(古いものはサーバーから消す。いちばん新しいものは `backup_jar` にも書くので、前の版でも 1 つは戻せる)。戻すときは、選んだ jar と今の jar の名前を入れ替え、今の jar を残した側に入れる。
  - サーバー本体の種類(`src/lib/software.ts` の `SOFTWARE`。03.54.00 から): サーバーの種類(Mod・プラグインの置き場所)とは別に、「どこから何の jar を取るか」を決める。`server_software.software` に選んだもの → jar の名前(サーバーの種類と合うもの)→ サーバーの種類の順に決める。Paper・Folia・Purpur・Leaf・Pufferfish・Velocity・Waterfall・BungeeCord・Fabric・Vanilla・Mohist・SpongeVanilla は入れ替えられ、Forge・NeoForge・Quilt・Arclight は新しい版の確認だけ(v02 の `mcnet.py` と同じ公式の取得先。BungeeCord は移った先の hub.spigotmc.org)。`BUILD_HOSTS` は Pterodactyl への取り込み・フォルダのサーバーの転送先・エージェントの `AGENT_PULL_HOSTS` で同じものを使う。
  - ビルドを選ぶ(`builds`・`install`): 配布元の一覧(新しい順に 25 個。Minecraft のバージョンも選べる。プロキシはプロキシの版)から選ぶ。取得先は、画面から来た URL ではなく、サーバーで一覧を引き直して決める。いちばん新しいものは安定版の中から選ぶ。Minecraft のバージョンを変えるとサーバーの種類のバージョンも変え、画面ではワールドのバックアップを勧める。
  - 新しいビルドのお知らせ: 新しい版の見回り(`runUpdateChecks`)で、Mod・プラグインの行と一緒に「・サーバー本体(…): 今 → 新しい」の行を作る(同じ行は 2 度知らせない。自動更新を入れたサーバーでも、サーバー本体は見る)。
  - 種類の判定(`detectServer`、v02 の detect_server): jar の名前・`SERVER_JARFILE`・決まったファイル(velocity.toml・purpur.yml・config/paper-global.yml・libraries/net/… など)・Pterodactyl の egg の名前から種類を、version_history.json・jar の名前・`MINECRAFT_VERSION` から Minecraft のバージョンを読む。Pterodactyl のサーバーを足したときに自動で埋め、画面の「サーバーのファイルから判定する」でも使う(決めるのは保存したとき)。
- サーバーの状態の人数(`servers.status` の `ping`、`mcping.ts`): Minecraft の Server List Ping でオンラインの人数・最大・名前の一部(12 人まで)・応答の速さを読む。設定の「問い合わせのアドレス」(`server.ping_address`、0.04.14 から)があれば、どの種類でもそこに問い合わせる。Pterodactyl は既定の割り当て(別名 → IP。0.0.0.0 ならパネルの名前)、フォルダのサーバーは 127.0.0.1 の `server-port`、エージェントはエージェントの `ping`(自分のサーバーのポートだけ。行き先は渡さない)。サービス版は、名前を引いた先が公開されたアドレス(`isPublicAddress`)のときだけつなぐ。Query は使わない。

- 配布元を探す(`library.identify`): このアプリの記録が無い jar を 1 回に 100 個まで読み(Pterodactyl はダウンロード用の URL から)、Modrinth の `version_files`(SHA-1)・Hangar の `versions/hash`(SHA-256。プラグインのサーバーの jar だけ。返るのはプロジェクトなので、新しい 100 個の版から同じ中身のものを探す)・CurseForge の `fingerprints`(`fingerprint.ts`、v02 と同じ MurmurHash2)で探す。見つかったものは `installed_mod` に記録し、ライブラリにも載せる(種類はサーバーの種類)。見つからないものは `uploads.fromServer` でアップロードしたものとして取り込める。

- 変更の履歴(表 `server_change`): `installInto` が入れる・更新を、`remove` が外すを残す。外すときは消さずに `<名前>.craftshelf-removed` に名前を変える(元に戻すと名前を戻す)。更新を元に戻すのは `fileById` で前の版を取り直す(SpigotMC はできない)。1 台につき新しい 30 件までで、古いものの残したファイルも消す。セットの「セットに無いものを外す」も同じように残す(外すのは `modTools.removeFrom` にまとめてある)。
- まとめて巻き戻す(0.04.44 から。`undoSince`、編集者以上): 選んだ変更と、それより新しい変更(`at` が同じか新しい・元に戻していない・展開は除く)を、新しい順に 1 件ずつ `undo` する。戻せないものがあればそこで止め、戻した数と止まったものを返す(それより古いものは戻さない)。まとめの単位は時刻(v02 の「同期 1 回分」の ID は v03 の記録に無い)。設定ファイル・本体・ワールドは対象にしない。
- 無効にする(`library.setEnabled`): 消さずに `<名前>.jar.disabled` に名前を変える(v02 と同じ)。`installed_mod` の記録の名前も変え、履歴(「無効にする」「有効にする」)から戻せる。無効にしたものは、更新の確認・セットでそろえる・自動更新・ほかのサーバーにそろえるで入れ替えない(比較の表・入っているものには「無効」と出す)。
- 設定フォルダの退避: プラグインを外す・更新で入れ替えるとき、jar の plugin.yml の名前と同じフォルダ(`plugins/<名前>/`)を `plugins/.craftshelf-config/<key>/<名前>/` に写し、`server_change.config_backup` に残す。元に戻すと上書きで戻す。Pterodactyl・フォルダ・エージェントのどれでも動くよう、`listFiles`・`readBytes`・`upload` だけで 1 ファイルずつ写す(隠しファイルは除く。100 個・20 MB・6 段を超えるフォルダは退避しない)。退避できなくても入れ替え・外すは続ける。
- 同じ名前のものを 2 つ入れない(03.67.01 から): `installInto` は入れたあと、同じフォルダの jar のうち、見分ける名前(`jar.ts` の `jarKey`: plugin.yml・paper-plugin.yml の name、fabric.mod.json などの id、mods.toml の modId)が同じものを「外す」と同じく外す(変更の履歴から戻せる)。ほかの jar の名前は、サーバー・場所・大きさが同じなら読み直さない。履歴を消すときに退避先も消す(フォルダのサーバーの `deleteFiles` も、Pterodactyl と同じくフォルダーを中身ごと消す)。
- ほかのサーバーにそろえる(`sets.copy`、画面は「ほかのサーバーとそろえる」。検証用から本番へ反映するのも同じ): そろえる元の `installed_mod`(無効にしたものは除く)と同じ版を、そろえる先の種類・バージョンに合うときだけ入れる(`versionsOf` に無い版は入れない。SpigotMC はいちばん新しい版のときだけ)。`update` = 入っているものだけ / `add` = 足りないものも / `mirror` = さらに、そろえる元に無いもの(このアプリで入れたもの)を外す。先で止めているもの・無効にしたものは変えない。元で止めているものは、先でも止める。プラグインと Mod のサーバーどうしはそろえない。
- ライブラリに取り込む(`library.adopt`、比較の表から): 配布元がわかっていてライブラリに無いもの(`catalog.orphans`)はそのまま載せる。記録の無い jar は `identifyIn` で中身から探し、見つからなければ `uploads.fromServer`(自分用の版だけ)。

- バックアップ(`backup.ts`、自分用の版・PGlite だけ): PGlite の `dumpDataDir`・`secret`・`library` を `tar` でまとめ、`/data/v03/backups` に新しい 5 個を残す。戻すときは `restore-pending.tar.gz` を置いて終了し、次の起動で(データベースを開く前・鍵を読む前に)`applyPendingRestore` が入れ替える。今のデータは `before-restore-<日時>` に移し、失敗したら元に戻して `restore-failed-…` に名前を変える。
  - 定期バックアップ(表 `backup_schedule`、03.53.00 から): 毎日 `time`(`tz` は保存したブラウザの時間帯)に作る。置き場所は `target_id` の保存先(`_craftshelf_backup/`。v02 と同じ場所で、名前が違うので混ざらない)か、null ならパネルの中。新しい `keep` 個を残す(手で作るときも同じ)。パネルの更新の記録(`panel-update.json`)の新しい `BACKUP_UPDATE_REFS`(5)件が指すバックアップは、`keep` に数えず消さない(「この更新の前に戻す」のため。03.62.01 から)。保存先に置いたものは一覧(`Store.list`)から、ダウンロード・戻すもできる。
- ワールドのバックアップ(`worlds.ts`、表 `world_backup`、03.53.00 から): Pterodactyl はパネルのバックアップ(Client API の backups。サーバー全体)を作り、名前が `CraftShelf ` で始まるもの(このアプリが作ったもの)だけを、鍵つき・作っている途中を除いて `keep` 個まで残す。ダウンロードは Wings の署名付きの URL へ移す。フォルダのサーバー・エージェント(自分用の版だけ)は、`level-name` と `_nether`・`_the_end` を `listFiles`・`readBytes` で 1 ファイルずつ読み、`tar.ts` で tar.gz に少しずつ書く(メモリは 1 ファイルぶん。100 MB を超えるもの・読めないものは飛ばして記録に書く。`session.lock` は入れない)。RCON・コンソールが使えれば `save-off`・`save-all flush` のあとで読み、終わったら `save-on`。置き場所は保存先(`_craftshelf_worlds/<サーバーの ID>/`)かパネルの中(`/data/v03/worlds/<サーバーの ID>/`)。大きいファイルを送る・読むのは `Store.putFile`・`Store.read`(ストリーム)。手で作るときは始めたらすぐ返し、終わると一覧・操作の記録(種類 `backup`、失敗は `errors` も)に出る。予約は 1 分ごとの `tick` で、`last_run_at` を条件付きで書き換えてから始める(終わるのは待たない)。
  - 戻す(`restore`、管理者以上。画面では 2 回確かめる): Pterodactyl はパネルの復元(`truncate` を選べる)。フォルダのサーバー・エージェントは、状態が止まっている(か分からない)ときだけ戻し、動いていれば `stop` を選んだときだけ止めて待つ(2 分)。tar.gz を `untarGz` で 1 ファイルずつ読み、1 つのワールド(と `_nether`・`_the_end`)の中のものだけを受け付ける。最初に出てきたフォルダごとに、今のフォルダを `<名前>.craftshelf-before-restore-<日時>` に名前を変えて残してから `upload` で書く。途中で失敗したら、書いたフォルダを消して名前を戻す。

- 時刻: 表の時刻は `timestamp`(時間帯なし)で、Drizzle は UTC として読み書きする。データベースのつなぎの時間帯を UTC にしている(`db/index.ts`。PGlite はパソコン・コンテナの時間帯を使うため。移行は切り替える前に流し、`0025_time_utc` がそれまでの時間帯で `now()` が入れた時刻を UTC に直した)。画面では利用者の時刻で出す。

- Modpack(`modpack.ts`): ファイルを持たないので、.mrpack は `modrinth.index.json` の mods/ の SHA-1 で Modrinth の版を探し(env.server が unsupported のものは飛ばす)、CurseForge は `manifest.json` の projectID を使う。名前はまとめて取り(Modrinth `/projects`・CurseForge `POST /mods`)、ライブラリに Mod として載せ、同じ名前のセットを作る。overrides は、サーバーを選んだときだけ、テキストの設定ファイル(`files.editable`)を 300 個まで書き込む(上書きする前の中身は `server_file_history` に残す)。
- Modpack の未登録の jar と外部 URL(0.04.43 から。自分用の版だけ。サービス版は今までどおり「見つからない」に出す): Modrinth にハッシュで見つからない .mrpack のファイルは、`downloads` の URL が許した先(`EXTERNAL_HOSTS` = .mrpack の決まりの cdn.modrinth.com・github.com・raw.githubusercontent.com・gitlab.com と、GitHub のリリースの転送先)のときだけ取ってきて(50 MB まで・転送 3 回まで)、sha512(無ければ sha1)が合えばアップロードとしてライブラリに載せ、セットにも入れる。`overrides/mods/*.jar`(.mrpack は server-overrides も、CurseForge は manifest の overrides)は、Modrinth で見つかればそのプロジェクト、無ければアップロードとして載せる。同じ中身がもうあれば、そのアイテムを使う。

- v02 から移る: v02 のパネル(`v03switch.py`)は GitHub のリリース `v03.xx.xx`(安定版)と `dev-v03.xx.xx`(開発版)の一式を取ってきて乗り換える(同じ版なら安定版)。安定版は `release-v03.yml` が作る(「最新」にはしない。v02 のインストーラー版が最新の正式リリースを見るため)。取り込み直すときは `reimport-pending` を置いて終了し、次の起動で `applyPendingReimport` が v03 のデータを `before-reimport-<日時>` に移す(データベースが空になるので、いつもどおり v02 から取り込む)。

- メール(`mail.ts`、Resend か SMTP): `MAIL_FROM` と、`RESEND_API_KEY` か `SMTP_URL`(03.96.00 から。nodemailer。送るときに初めて読み込む)があるときだけ送る(両方あれば Resend)。サービス版はメールアドレスの確認を必須にする(`requireEmailVerification`。確かめていない人がログインしようとしたら、確認のメールを送り直す)。パスワードの再設定・招待(URL を決めているとき)も送る。送れなくても、処理は止めない(記録に残す)。

- エージェント(`agent-hub.ts`・`agents.ts`・`src/agent/main.ts`、表 `agent`・`agent_server`): 家の中から外向きにロングポーリングで取りに来る。頼めるのは `AGENT_METHODS` だけで、エージェントも同じ一覧で確かめる。フォルダの操作は `local.ts` をそのまま使い、取り込む URL は最初から配布元の公式の取得先だけに絞る。古いエージェントが知らない取得先(あとから足した Hangar など)を断ったら、パネルが `fetchVerified` で取ってきて配布元の記録と照合し、`upload` で送る(100 MB まで)。サーバーは `kind = "agent"` で、`serverOf` が `agentClient`(Pterodactyl と同じ形)を返す。詳しくは docs/AGENT.md。

## 予約

- チームごとに 1 つ(表 `team_schedule`)。曜日・時刻(`tz`、いまは日本時間)・すること(`check` = 確かめるだけ / `sync` = そろえる)。決めるのは `server: ["update"]`。
- `src/server/startup.ts` が 1 分ごとに `tick` を呼ぶ(処理ごとに、前の回が終わっていなければ飛ばす)。時刻になったチームは、動かす前に `last_run_at` を条件付きで書き換え、書き換えられたときだけ動かす(同じ分に 2 回・複数のプロセスで重ねて動かさない)。
- 中身は `setService.runForSchedule`(画面からは呼ばない)。セットを結び付けたサーバーを 1 台ずつ `applyTo` し、1 台が失敗しても残りは続ける。結果は `schedule` の種類で記録する(user_id は null)。
- サーバーごとの予約(表 `server_schedule`、03.55.00 から。v02 の予約同期): `mode` = off / daily / weekly(`dow`)、`time`(`tz`)、すること `action` = update(入っているものを最新に)/ sync(結び付けたセットでそろえる)、`restart` = 何か変えたら再起動する。決めるのは `server: ["update"]`。`serverTick` が 1 分ごとに、チームの予約と同じく `last_run_at` を条件付きで書き換えてから動かし、結果をいつも `schedule` の種類で記録する(Discord には、何か変えたとき・失敗したときだけ送る。`record` の `quiet`、03.56.00 から)。チームの予約(`team_schedule`)とは別に動く。v02 の `sched_*` は `maybeImportV02Schedules` で一度だけ update として引き継ぐ(結果は `/data/v03/import-v02-schedule.json`)。
- サーバーごとの自動更新(`server.auto_update`、入れる・やめるのは `library: ["edit"]`): 同じ 1 分ごとの見回りで `setService.runAutoUpdates` を呼ぶ。前に確かめてから 6 時間(`AUTO_UPDATE_EVERY`)たったサーバーを、`auto_updated_at` を条件付きで書き換えてから動かし、入っているものを `applyTo`(`sync`)で新しい版にする(止めたもの・無効にしたものは除く)。何か変えたとき・失敗したときだけ記録する。v02 で自動更新をオンにしていたサーバーは `maybeImportV02AutoUpdate` で一度だけ引き継ぐ(結果は `/data/v03/import-v02-auto-update.json`)。

## ファイルとコマンド

- コマンド(`src/server/files.ts` の `command`)は Pterodactyl の `/command` に送る。1 行・500 文字まで、権限は `server: ["control"]`。出力はウェブソケットが要るので、いまは受け取らない(パネルのコンソールで見る)。
- 設定ファイルは、サーバーのフォルダーの中の相対パスだけ(`cleanPath`。`..`・`.`・空の区切り・改行を断る)。開けるのはテキストの拡張子(`TEXT_FILE`)で 512 KB までのものだけ。見る・直すのは `files: ["edit"]`(パスワードなどが入っていることがあるため。管理者以上。03.59.00 までは `server: ["update"]`)。チームが「編集者にも許す」(表 `team_option.editor_files`、決めるのは `member: ["update"]`、既定はオフ)を選ぶと、編集者の既定に `files:edit` が入る(`permsOf`。人ごとの足し引きはその上に効く。割り当てたサーバーだけ)。
- 圧縮ファイル(.zip・.tar・.tar.gz・.tgz)は「展開」で展開できる(下の「圧縮ファイルの展開」。安全のための確かめ・上限・予約領域・取り消し)。
- 保存する前に、画面で書き方を確かめる(`src/lib/syntax.ts`: JSON は `JSON.parse` と場所を探す小さな読み手・YAML は `yaml`・TOML は `smol-toml`・properties は `\u` の形だけ)。誤りがあれば行番号つきで知らせ、それでも保存するかを聞く(サーバー側では断らない)。
- 保存するときは、開いたときの中身(base)とサーバーのいまの中身を比べ、違えば保存しない(409)。保存する前の中身を表 `server_file_history` に残す(1 ファイル 30 件)。

## 圧縮ファイルの展開(03.78.00 から)

サーバーの「ファイル」タブで、`.zip`・`.tar`・`.tar.gz`・`.tgz` を展開できる。方針は **安全 > 便利**。「絶対に容量が足りなくならない」は文字どおりには保証できない(展開中にサーバーや別のプログラムがディスクを使う・Pterodactyl は別のプロセス(Wings)が展開する)ので、次の 3 つを重ねて、実際には起きないようにする。保証できないことは最後に書く。

- 権限: ファイルを書く権限(設定ファイルの編集と同じ `files:edit`)+ そのサーバーへの割り当て(`serverOf`)。閲覧者は「展開」が出ず、サーバー側でも 403。ほかのチームのサーバーは 404。API トークンは管理の範囲(`files:edit` は管理の範囲の権限)。サービスは `src/server/extract.ts`(`instance.ts` の `extract`)。REST は `/api/v1/servers/:id/extract/plan`・`extract`・`extract/state`・`extract/cancel`・`extract/undo`。
- 形式は `src/lib/archive.ts` の拡張子で決める。`.7z`・`.rar`・`.zst` などは「この形式は展開できません」と理由つきで断る(新しい依存は足さない。Node の `zlib` と、自分たちの zip・tar の読み取りだけ)。暗号化された zip・マルチパート・ZIP64・自己展開(先頭に余分なデータ)は断る。**入れ子の圧縮ファイル(zip の中の zip)は展開しない**(1 つのファイルとして置く)。

### 1. 読むだけの事前の確かめ(展開を始める前。ディスクには 1 バイトも書かない)

`extractPlan`(画面の確認のシート)と、`extractStart` の最初(**呼ぶ側の確かめを信用せず、必ずやり直す**)で同じ `prepare` を動かす。

- 中の一覧を読む: zip は末尾の中央ディレクトリ(`scanZip`。局所ヘッダーの名前が目次と同じか・データが重ならないか・先頭に余分なデータが無いかも見る)、tar は先頭から(`walkTar`。チェックサムも確かめる。PAX・GNU の長い名前を読む。tar.gz は少しずつ展開しながら読む)。宣言された大きさは信用せず、展開中に実測で突き合わせる(下の 2)。
- 数える: ファイル数・合計・1 ファイルの最大・フォルダの深さ・圧縮率。**上限**(`EXTRACT_LIMITS`。サーバーの設定では変えられない): ファイルとフォルダの合計 20,000 個・深さ 32・1 ファイル 2 GiB・合計 10 GiB・圧縮率 200 倍(展開後が 64 MiB 以下は率を見ない。jar など)・圧縮ファイル自体 4 GiB(Pterodactyl は 512 MiB)。超えたら断る。
- 名前(`cleanEntryName`・`Guard`): 1 つでも違反があれば、**何も展開せずに全体を断り**、理由と該当の名前を出す。絶対パス・`..`・`.` を含むパス・ドライブ名(`C:`)・バックスラッシュ・NUL と制御文字・空の名前と要素(`//`)・Windows で使えない文字(`< > : " | ? *`。`:` は NTFS の代替データストリームにもなる)・Windows の予約名(CON・PRN・AUX・NUL・COM1〜9・LPT1〜9)・末尾が `.` か空白・長さ(1 要素 255 バイト・全体 1,024 バイト)・`.craftshelf-` で始まる名前(CraftShelf 自身の一時フォルダ・退避と混ざらないように)。先頭の `./` だけは外す(tar の `.` から始まる名前)。
- リンク: シンボリックリンク・ハードリンク・デバイス・FIFO(zip の Unix の外部属性・tar の型フラグ 1・2・3・4・6)は**すべて断る**。リンクは作らないので、リンク経由の脱出が無い。
- 衝突: 同じ名前の重複・大文字小文字だけが違う名前・Unicode の正規化(NFC/NFD)で同じになる名前(Windows・macOS で上書きされる)・ファイルとフォルダが同じ名前。展開した名前は正規化せず元のまま(衝突の確かめだけ正規化する)。
- 数字(03.78.01 から): tar の pax の大きさ・ヘッダーの大きさ・`statfs` の値は、有限で 0 以上の安全な整数(2^53 未満)だけを使う。NaN・負・小数・指数・16 進・巨大なものは、その tar 全体を断る(使えない数が、容量・上限の比較をすり抜けるのを防ぐ)。容量・上限の比較は、すべて「通る条件」を肯定形で書き、NaN・Infinity・undefined は通さず止める側に倒す。`statfs` の値が使えなければ「空き容量が分からない」として断る。大きさの合計が 2^53 を超えるときも断る。
- tar・zip の読み方の追加: フォルダ・リンク・拡張ヘッダーの「データ部」は 64 KiB まで、tar を読む総量は「合計の上限 + 64 MiB」まで、エントリーの数は上限の 3 倍まで(超えたら断る。大きなデータ部を読み捨てさせて CPU を使わせない)。ustar の prefix は POSIX の ustar(「ustar」+ NUL)のときだけ使う(GNU 形式の 345 バイト目以降は時刻などが入っている)。型 S・pax の `GNU.sparse.*`(穴あきファイル)・全体に効く pax(g)の path・size は断る。確かめと展開で、フォルダかどうかの判定は同じ(型 0 で名前が `/` で終わる v7 のフォルダも、フォルダ)。zip は「最後の EOCD の署名」を採り、その終わりがファイルの終わりと合わないものは断る。zip の「作った OS」が Unix 以外でも、Unix のモードがリンク・デバイス・FIFO なら断る。
- 名前の追加: Windows の短い名前の形(`PROGRA~1`・`LONGFI~1.TXT`)・予約名(`COM¹`・`LPT²`・`CONIN$`・`CONOUT$`・`CLOCK$`)・見えない文字・向きを変える文字・壊れたサロゲート・大文字の `.CraftShelf-` も断る。衝突の鍵は、正規化したうえで大文字にして小文字に戻す。画面・記録に出す名前は、見えない文字を U+XXXX の形で見せ、画面は名前の部分を英訳しない。
- 守る場所: `server.properties` の `level-name` は Java の Properties と同じに読む(`=`・`:`・空白の区切り・`#`/`!` のコメント・同じ項目は最後が勝つ・バックスラッシュによる継続行とエスケープ)。値は正規化(`./`・`a/../w`・末尾のスラッシュ)・大文字小文字をそろえて比べ、読めない・空・外を指す・絶対パスのときは `world` と `world_nether`・`world_the_end`。展開先と圧縮ファイルの中のフォルダの名前がサーバーのフォルダの中のリンクなら、その行き先の実際の場所(`realpath`)も、守る場所・サーバーのフォルダの外と比べる(「ここに展開」の置く直前にも)。
- 展開先(`mode`): 既定は **`folder` = 圧縮ファイルの名前のフォルダを新しく作って展開**(`plugins/Foo.zip` → `plugins/Foo/`。使われていれば `Foo-2/`)。`here` = いまのフォルダに直接。`here` は、展開先に同じ名前のファイル・フォルダがあれば**上書きせず全体を断る**(衝突の一覧を出す。「上書き」の選択肢は作らない。フォルダ同士は中へ進んで混ぜるが、同じ名前のファイルがあれば衝突)。展開先は、サーバーのフォルダの中だけ(`cleanPath`・`inside`)。**ワールド(`server.properties` の `level-name` と `_nether`・`_the_end`)・`logs/`・`.craftshelf-*` の中へは展開しない**(展開先のほか、`here` で圧縮ファイルの中の名前がそこに当たるときも断る)。守る場所は、サービスの言うことを信用せず、フォルダのサーバー・エージェントが自分の `server.properties` から決める。
- 容量(ここが最重要): 展開後の合計(の確実な上限 = 1 ファイルずつブロックに切り上げた大きさ + フォルダ)と、**サーバーの空き容量**を比べる。**予約領域**を必ず残す: `max(1 GiB, ボリュームの 5%)`(Pterodactyl はそのサーバーのディスクの上限の 10%)。展開に使えるのは「空き − 予約領域」の **80% まで**。**空き容量が分からなければ断る**。空き容量の取り方: フォルダのサーバー・エージェントは `fs.statfs`(展開先のあるボリューム)。Pterodactyl は `GET /servers/{id}` の `limits.disk`(MB)と `resources` の使用中で「上限 − 使用中」。上限が 0(無制限)のときはボリュームが分からないので、合計 1 GiB までに限る。環境変数 `CRAFTSHELF_EXTRACT_RESERVE_BYTES` で、予約領域を**増やせる**(減らせない。パネルでもエージェントでも)。
- 結果は確認のシートに出る: ファイル数・合計・展開先・展開後の空き(予約領域を引いた余裕のバー)・衝突・断る理由(赤)。OK のときだけ「展開する」を押せる(`confirmDialog`)。

### 2. 展開中の見張り(ディスクに書くのは、展開先と同じボリュームの一時フォルダだけ)

`run`(フォルダのサーバー・エージェント。`extract-safe.ts`)。

- 一時フォルダ `<展開先の親>/.craftshelf-extract-<乱数>/` に展開し、最後に **rename 1 回**で置く(同じボリュームなので追加の容量を使わず、途中の状態は見えない)。`here` は一時フォルダから 1 つずつ、同じ名前があれば失敗する置き方(`link` + `unlink`。使えない場所では確かめてから `rename`)で置き、同名が出たらそこで止めて置いた分(と作ったフォルダ)を戻す。展開先の親が見えない・シンボリックリンクがフォルダの外を指しているときは置かない。サーバーのフォルダの一番上に印(`.craftshelf-extract-<乱数>.job`。一時フォルダの場所と時刻)を置く。
- **書いたバイト数を数え続ける**(宣言ではなく実際に書いた量)。1 ファイルが宣言より大きければ即中止(宣言が嘘の zip 爆弾)。宣言と違えば・CRC が合わなければ中止。事前に数えた合計を超えたら中止。tar は展開中も名前・種類・数・大きさを確かめ直す(圧縮ファイルが途中で書き換えられても)。
- **16 MiB(2,000 ファイル)ごとに空き容量を測り直し**、「いまの空き − まだ書く分」が予約領域を割りそうなら即中止(サーバーやほかのプログラムが同時にディスクを使っても、予約領域は割らない)。空き容量が分からなくなっても中止。
- ファイルは 0644・フォルダは 0755 に固定(実行ビット・setuid は付けない。所有者の情報は使わない)。
- 同時に展開できるのは、サーバーごとに 1 つ(2 つ目は「展開中です」と断る。サービスでサーバーごと・エージェントと `local.ts` でフォルダごと)。**キャンセルできる**(後片付けもする)。進み(書いたバイト数 / 合計・ファイル数)は `extractState`。展開は始めたらすぐ `jobId` を返し、バックグラウンドで動く。サービスが、終わるまで(1 秒ほどごとに)見て、終わったら記録する(画面を閉じていても残る)。

### 3. 後片付けと取り消し

- 途中で何かが失敗したら(エラー・キャンセル・容量・名前の違反・プロセスの終了)、**一時フォルダを丸ごと消して、元の状態に戻す**(展開先に何も残さない。開いたままのファイルを閉じてから消す。Windows は開いていると消せないため。一時フォルダが差し替えられていたら、その道は外へ続いているおそれがあるので消さない)。プロセスが終わるとき(`exit`)と、**SIGTERM・SIGINT(Docker の停止・Ctrl+C)**でも、同期で消す。強制終了で残ったものは、パネルの起動のとき(20 秒後)・1 時間ごと・展開を始める前・エージェントの起動のときに掃除する。**消すのは、こちらが作った印があるものだけ**: サーバーのフォルダの一番上の `.craftshelf-extract-<id>.job`(`{id, tmp}`)が指す一時フォルダの中に、同じ id・同じサーバーのフォルダ(`root`)の印 `.craftshelf-extract.mark`(起動 ID・pid・作った時刻)があるもの。印の無い `.craftshelf-extract-…` は**利用者のものとして消さない**。印の指す先がサーバーのフォルダの外(リンクを通る道を含む)・`.craftshelf-extract-` で始まらない名前のものも消さない。持ち主(別の起動で、pid が生きていない)がいなくなったものはすぐ、そうでなければ印の時刻(展開中は 16 MiB ごとに更新する)が 10 分より古いものを消す。この起動の動いている展開は触らない。
- 展開を始めるとき、**変更の履歴(`server_change`。表・項目は足していない)に「展開中」の行を先に書く**(取り消しのための一覧を持つ前の行。`action = "展開中"`)。サーバーごとの同時 1 つは、まず DB の「展開中」の行(6 時間以内)で決める(`pg_advisory_xact_lock` の中で確かめて書くので、複数のプロセスが同時に始めても 1 つだけ通る。プロセス内の確かめも併用)。終わると行を「展開」(ファイル数・大きさ・展開先と、**取り消しのための一覧 v2**: 展開先・作ったファイルの名前・大きさ・更新時刻・内容の sha256・作ったフォルダ)にし、操作の記録に「圧縮ファイルを展開」を残す。失敗・キャンセルは行を消して操作の記録に残す(失敗は `errors` にも)。サービスが再起動して見張りが途切れても、起動のとき(`extract.recover`)「展開中」のまま残った行を片付ける: フォルダのサーバー・Pterodactyl は展開がこのプロセスの中にあったので「展開中断」(結果不明)にして操作の記録に残し、エージェントは**エージェントに状態を問い合わせて**(`extractState`。つながるまで 5 秒ごとに 15 分まで)、終わっていれば履歴に反映する(プロセスは 1 つの前提。ほかのプロセスが動かしている展開を、起動したプロセスが中断にしないとは限らない)。「元に戻す」(`extract.undo`。ファイルを書く権限)は、**展開で作ったものだけ**を消す: ファイルは、種類(ファイル。リンクでない)・大きさ・**内容の sha256** が展開したときと同じものだけを消す(同じ大きさで中身だけ書き換えられたもの・時刻を戻されたもの・リンクや別のものに入れ替えられたものは残す)。ハッシュの無いもの・読めないものは残して「確かめられなかった」に数える。フォルダは、親の一覧で種類(フォルダ)を確かめ、空のときだけ消す(ファイルやリンクに入れ替えられていたら消さない。利用者が足したものがあれば残す)。結果に、消した・残した(変えられていた)・確かめられなかった・フォルダの消した/残した数が出る。展開した側(フォルダのサーバー・エージェント)は書きながら sha256 を数え、Pterodactyl は圧縮ファイルの中身から数える(32 MiB を超えるファイルは Wings から読み比べない = 確かめられないものとして残す)。一覧が壊れていれば(名前の確かめを通らなければ)戻さない。アドオンの「元に戻す」(`library.undo`)では戻せない。
- 元の圧縮ファイルは**消さない**。

### つなぎ方ごと

- **フォルダのサーバー・エージェント**: 自分たちで展開する(`localClient` の `extractPlan`・`extractStart`・`extractState`・`extractCancel`)。エージェントは `AGENT_METHODS` の `extractPlan`・`extract`・`extractState`・`extractCancel` で頼まれ、**エージェントの上で同じ確かめ・展開をする**(上限・名前・リンク・容量・後片付けは、エージェント側でも必ず働く。守る場所・空き容量はエージェントが自分で決める・測る)。サービス(パネル側)は指示と進みの受け取りだけで、負担を増やさない。エージェントの版は 1.2.0(古いエージェントは断られ、画面に入れ替えを案内する)。
- **Pterodactyl**: 圧縮ファイル(512 MiB まで。超えるものは「パネルのファイルマネージャで展開してください」と断る)を `readBytes` で読み、一覧・名前・大きさ・容量を**こちらで確かめて**、全部通ったときだけ Wings の展開(`POST /files/decompress`、`{root, file}`)を呼ぶ。Wings は圧縮ファイルのあるフォルダに展開するので、`folder` では、新しいフォルダを作り(`create-folder`)、圧縮ファイルを `.craftshelf-extract-<乱数>.<元の拡張子>` の名前でそこへ移し(同じボリュームの rename)、展開して、元の場所に戻す(失敗したら、圧縮ファイルが戻っているときだけ、作ったフォルダを消す)。Wings は中のパスの確かめとディスクの上限を持つが、**こちらの予約領域・展開中の見張り・途中のキャンセル・一時フォルダ方式は効かない**(画面にも「Pterodactyl は、パネル側で展開します。事前の確かめだけが働きます」と出す)。取り消しの一覧は、圧縮ファイルの一覧から作る(`here` で、もとからあったフォルダは数えない)。

### 保証できないこと(正直に)

- **同時に別のプログラムがディスクを使う**: 16 MiB ごとの測り直しの間(と、測り直しから止めるまで)に使われた分は防げない。予約領域(1 GiB か 5% 以上)が、その余裕。ディスクが同時に急に埋まるサーバーでは、予約領域を `CRAFTSHELF_EXTRACT_RESERVE_BYTES` で増やす。
- **Pterodactyl の展開は、Wings が行う**: こちらの予約領域・展開中の見張り・キャンセル・一時フォルダは効かない。事前の確かめ(名前・リンク・大きさ・圧縮率・容量の見積もり)と、パネルのディスクの上限(Wings が持つ)だけ。宣言と違う圧縮ファイル(zip 爆弾)は、事前の確かめでは宣言(中央ディレクトリ)しか見られない。
- **確かめと展開のあいだに書き換えられた圧縮ファイル・差し替えられたフォルダ**: 展開のたびに確かめ直し、展開中も宣言・CRC・名前を突き合わせ、**書く直前ごと(`mkdir` の前・ファイルを開く前・最後の rename の前・「ここに展開」の置く前)に、一時フォルダ・置き先の実際の場所(`realpath`)が、確かめたサーバーのフォルダの中にあることを確かめる**(リンク・junction への差し替えで外へ書かれないように。フォルダは 1 段ずつ作る)。ただし Node には、開いたフォルダの記述子を基準にたどる(`openat`)道が無いので、**確かめてから書くまでの一瞬の窓は残る**(完全には防げない)。サーバーのフォルダに書き込める人は元から書き込めるが、パネルが動かす権限で外に書かせる差し替えは、この窓の分だけ可能性が残る。差し替えを見つけたときは止めて消すが、差し替えられた一時フォルダ自体は(道が外へ続くので)消さず、孤児として残ることがある(印があるので、あとで持ち主が見つからなくなれば掃除する)。
- **`folder` の最後の rename と同時に、同じ名前のフォルダを作られる**: 直前に確かめるが、確かめと rename のあいだの一瞬は防げない(同名の空のフォルダなら置き換わることがある)。`here` は `link` が使える場所では防げる。
- **「元に戻す」は内容の sha256 で見分けるが、確かめてから消すまでの間に書き換えられたら防げない**。Pterodactyl は 32 MiB を超えるファイルを読み比べられないので残す(消えずに残る)。展開のときの sha256 は、展開した側が数えるので、展開と同時に別の人が同じファイルを書き換えた場合は、書き換えたあとの中身が基準になる。
- **Pterodactyl の確かめは、Wings の読み方と食い違う余地が残る**: zip の末尾は「最後に見つかった EOCD の署名」を採り(Go の `archive/zip`・Python の `zipfile` と同じ)、その終わりがファイルの終わりと合わないものは断る。tar は GNU/pax の `GNU.sparse`・全体に効く拡張ヘッダー(g)の path・size を断る。それでも、Wings が使う圧縮ライブラリの読み方すべてと一致する保証はない(だから、事前の確かめを通っても、Pterodactyl では予約領域・展開中の見張りは効かない)。
- **Pterodactyl の確かめは、圧縮ファイルをメモリに読む**: 同時に 2 つ・読み込み中の合計 768 MiB まで(超えたら「しばらくしてからやり直してください」)。それでも、サービスのメモリが少ない環境では、512 MiB の圧縮ファイルを確かめる間は余裕が要る。
- **8.3 の短い名前・大文字小文字・正規化の同一視**: 8.3 の形(`PROGRA~1`)・`ſ`・`ı`・`ς`・`µ` など大文字にすると同じになる名前は断るが、ファイルシステムごとの同一視のすべてを網羅してはいない(置く段階で同じ名前があれば、上書きせずに止める)。
- **展開先のリンクの確かめは、リンクをたどれるフォルダのサーバー・エージェントだけ**: `server.properties` の `level-name` は Java の Properties と同じに読み、正規化・小文字・末尾のスラッシュを除いて比べ、リンク(junction・シンボリックリンク)の行き先の実際の場所も守る場所と比べる。Pterodactyl は Wings の中のリンクを見られない(Wings のパスの確かめに任せる)。
- ファイル名の安全のために、Windows で使えない文字(`? * : < > |` など)を含む名前は、Linux でも展開しない(Minecraft のファイルでは使われない)。
- Windows ではファイルの権限(0644 / 0755)を確かめられない(Linux のテストでだけ確かめる)。

## フォルダでつなぐサーバー(自分用の版だけ)

- 表 `local_server`(サーバー 1 台に 1 行。`server.kind = "local"`)。`src/server/local.ts` の `localClient` は Pterodactyl のクライアントと同じ形(`PteroClient`)で、`serverOf` が種類で切り替える。ほかの処理(ライブラリ・セット・予約・ファイル・ポート)は変えない。
- 使えるのは `deps.local` があるとき(`CRAFTSHELF_MODE=self`)だけ。サービス版はクラウドで動くので、利用者のフォルダは見えない。
- フォルダは絶対パスで、あるフォルダだけ(`checkRoot`)。パネルのデータ(`DATA_DIR`)とそれを含むフォルダは断る。中のパスは `inside` でフォルダの外(`..`・外を指すシンボリックリンク)を断る。
- アドオンは、パネルが配布元の CDN(cdn.modrinth.com・api.spiget.org → cdn.spiget.org・forgecdn.net・hangarcdn.papermc.io)から取ってきて置く(転送は、これらへのものだけを 3 回まで追う。300 MB まで。いったん .part に書いてから名前を変える)。
- 起動・停止: `command`(`spawn` でサーバーのフォルダで実行。起動は待たない、停止は 120 秒まで待つ)/ `docker`(`/var/run/docker.sock` の HTTP API)。RCON(`rcon`)はコマンド・停止(停止のコマンドが無いとき)・状態に使う。パスワードは `seal`(`rcon:<サーバーの ID>`)。設定できるのは `server: ["update"]`。
- v02 からの取り込み(`importFolders`): `kind=local` のうち、このマシンから見えるフォルダのものを、起動・停止・RCON の設定と一緒に取り込む(RCON のパスワードは v02 の鍵で開いて、v03 の鍵で包み直す)。

## アップロードしたアドオン(自分用の版だけ)

- 「ファイルは利用者側だけに置く」の方針に合わせ、自分用の版(利用者のサーバー機)でだけ受け付ける。サービス版では使えない(`deps.local` が無い)。
- ライブラリの項目は `source = "upload"`(`project_id` はこのアプリが作る ID)。版は表 `library_file`(保存先・中の場所・大きさ・SHA-256・版・動くサーバーの種類)。同じ種類で名前が同じなら同じ項目の新しい版、同じ SHA-256 は 2 度入れない。版の出どころは `library_file.origin`(03.76.00 から。upload = 画面・API のアップロード、server = サーバーにあった jar を「ライブラリに取り込む」で取り込んだ、upstream = 配布元から保存した、v02 = v02 から取り込んだ、"" = それより前の行で今までの表示のまま。画面の言葉は `src/lib/origin.ts` の 1 か所)。
- jar は `src/server/jar.ts` で、zip の目次から説明ファイルだけを取り出して読む(展開しない。1 ファイル 1 MB まで)。
- 保存先のあいだで移す(`moveFiles`、管理者以上): 1 つずつ、移した先に書いて読み直し、SHA-256 が合えば `target_id` を書き換えてから元を消す。合わない・失敗したものは元に残す。
- 保存先(表 `storage_target`。設定は `seal` で暗号化): パネルの中(既定、`/data/v03/library`)・フォルダ・WebDAV・SMB。SMB は `node-smb2`(SMB 2.0・2.1、NTLMv2 に固定)で、1 回の操作ごとにつないで切る。通信への署名・SMB 3 には対応していないので、それを必須にしている相手はマウントしてフォルダとして使う。中の場所は `<種類>/<名前>/<ID の頭>-<ファイル名>`。保存先を切り替えても、いままでのファイルは元の保存先のまま(`target_id`)。ファイルが残っている保存先は消せない。
- サーバーへは `installInto` が、サーバーの種類に合う作り(`loaders`)のいちばん新しい版を、保存先から読んで送る。Pterodactyl は `files/upload` の署名付きの先へ multipart で送る(undici の fetch には undici の FormData を使う)。フォルダのサーバーは書き込む。
- v02 からの取り込み(`importUploads`、ライブラリ・セットより先に行う): 配布元がわからないプラグイン・Mod を `upload` の項目にし、版は v02 の保存先のファイルをそのまま指す(コピーしない)。v02 のパネルの中(`/data`、中の場所は `library/<relpath>`)・WebDAV・SMB を v03 の保存先として登録する(使う保存先にはしない)。NFS など v03 に無い方式は飛ばす。動くサーバーの種類は v02 の `meta.loader` の表示から決める。
- アップロード・ダウンロードはファイルをそのまま送るので、サーバーの関数ではなく `/api/library/upload`・`/api/library/files/<ID>` の口を使う(権限の確認は `uploadService`)。
- 1 つ 1 GB まで(v02 と同じ。`UPLOAD_LIMITS.fileBytes`)。`receive` は権限を確かめてから、本文を `/data/v03/tmp` に少しずつ書き(上限を超えたらやめる)、jar はファイルの目次と説明ファイルだけを読み(`jar.ts` の `fileSource`)、保存先へは `putFile` で送る。ダウンロード・共有リンク(1 つのとき)は `Store.read` で少しずつ返す。サーバーへ送るとき(`installInto`)は保存先から一時フォルダに少しずつ写し(`withTemp`)、`PteroClient.upload` にファイルの場所を渡す(Pterodactyl はアップロード用の URL へ `openAsBlob` で少しずつ流す、フォルダのサーバーはファイルを写す)。サーバーの jar を取り込むとき(1 GB まで)も `readToFile` で一時フォルダに少しずつ書く。エージェントとのやりとりは JSON(base64)なので、エージェントのサーバーとやりとりするファイルは `AGENT_LIMITS.fileBytes`(100 MB)までで、超えるものは送る前に断る(03.62.01 から)。画面は、いくつでも・フォルダごと(中の .jar だけ)・ドラッグ&ドロップで選べ、1 つずつ順に送る。

## 共有リンクと利用状況

- 配布元のファイルの保存(03.61.00 から、自分用の版だけ。v02 と同じく使えるように。`src/server/saved.ts`): 版は `library_file` に、アップロードしたものと同じく持つ(`upstream_version_id` = 配布元の版の ID。"" はアップロードしたもの)。保存するか(`library_item.keep_files`: "" = チームの既定 / on / off、チームの既定は `team_option.keep_files`。既定は保存しない)が on なら、`installInto` が配布元から入れたあとに同じ版を保存する(`fileStore.saveUpstream`。配布元の CDN からだけ・転送も CDN の中だけ・1 GB まで・一時フォルダに少しずつ書いて jar を読み、使っている保存先へ)。手でも版の一覧・「保存した版」から保存できる(`saved.save`、`library: ["edit"]`。SpigotMC はいちばん新しい版だけ)。保存が有効なアイテムは、1 分ごとの処理(`saved.tick`、v02 の auto_download)が 1 日 1 回、受け取る版のとおりのいちばん新しい版を保存先に取ってくる(`library_item.saved_checked_at`。新しい版の見回りと同じ `UPDATE_CHECK_EVERY`・1 回に `UPDATE_CHECK_BATCH` 件。03.63.00 から)。保存した版があれば、`installInto` は配布元から取らず保存先から送る。配布元につながらない・合う版が無いときは、保存した版のうちサーバーの作りに合ういちばん新しいもの(`savedPick`)を使い、名前はライブラリのものを使う。サービス版は保存先が無いので保存しない(容量の心配もない)。
- 古い版の自動整理(v02 01.04。`fileStore.prune`): アイテムの `keep_versions`(null = チームの `team_option.keep_versions`。0 は整理しない)を超えた古い版(新しく保存・アップロードした順)を、保存先からも消す。サーバーに入っている版(`installed_mod.version_id`)・セットで固定した版(`addon_set_item.version_id`)は消さない(`keptVersions`)。保存・アップロードのあと・設定を変えたときに行う。ライブラリから外すと、その版も保存先から消す。
- まとめて zip(v02 の items/zip・sets/download): `/api/library/zip`(GET の ids・set か、画面からはフォームの POST)。保存した版(アイテムごとにいちばん新しいもの。セットは固定した版)だけを、種類ごとのフォルダ(plugins/・mods/ など)に入れる。`zipStream` が 1 つずつ読みながら deflate で書く(大きさは後ろのデータ記述子に。ZIP64 は使わないので 3.5 GB まで)。保存していないものは入れず、先に `zipPlan` で知らせる。共有リンクの zip も同じく少しずつ作る。
- 保存先の状況と中身(v02 の storage/status・contents、`storage: ["manage"]`): `Store.ls`(フォルダの中。WebDAV は PROPFIND の response ごと)でつながるか・応答の時間、`Store.space`(フォルダは statfs・WebDAV は RFC 4331 の quota・SMB は QUERY_INFO の FileFsFullSizeInformation。node-smb2 に無いので、そのメッセージだけ `smbSpace` で組み立て、答えはライブラリより先に `hookQueryInfo` で受け取る。5 秒ずつ・全体で 10 秒、失敗したら出さない)で容量と空き。中身は 6 段・2000 個まで、登録しているファイルにはアイテムの名前を付け、登録していないものは「記録なし」、inbox/ のものは「取り込み待ち」。
- 保存先からの取り込み(v02 の scan の inbox。`storage: ["manage"]` と `library: ["edit"]`): 保存先の `inbox/` の .jar・.zip・.mrpack(200 個まで)を一時フォルダに読み、Modrinth(SHA-1)・CurseForge(フィンガープリント)で探す。見つかれば配布元のアイテムの保存した版に、見つからなければ `uploads.ingest` でアップロードしたものにして、その保存先に置き、inbox/ から消す。読めないものは残して理由を返す。
- アップロードした版の読み直し(v02 の deps/rescan。0.04.42 から。`saved.rescan`、`storage: ["manage"]`): 保存先にあるアップロードした版(`origin` が upstream でなく、`upstream_version_id` が空)を古い順に 200 個まで読み直し、`analyzeJar`・`analyzePack` で動く作り・対応 MC と、空なら版の番号を作り直す。前提は入れるたびに jar から読むので残さない。
- アドオンの整理(v02 01.15。`/cleanup`、`library: ["edit"]`): 古い版(新しい方から n 個より古い)・同じ版の重複・長く更新の無いもの(配布元の最後の更新 = Modrinth の updated・CurseForge の dateModified・SpigotMC の updateDate、アップロードしたものは最後に版を足した日)・どのサーバーにも入っていないもの(プラグイン・Mod・データパック。セットに入っているものは最初は選ばない)を抜き出し、選んだ版・アイテムを消す。サーバーで使っている版・固定した版は出さない。
- v02 からの取り込み(`maybeImportV02Saved`、ユーザーごとの権限のあとで一度だけ。結果は `/data/v03/import-v02-saved.json`): v02 の auto_download → チームの「保存する」、items.keep_versions → アイテムの残す数(v03 で決めたものは上書きしない)、配布元のわかるアイテムの v02 のファイル → 保存した版(v02 の保存先のファイルをそのまま指す。配布元の版は Modrinth の SHA-1 で探し、わからなければ `v02:<版の番号>`)。
- 共有リンク(表 `share_link`、自分用の版だけ): アップロードしたもの(03.61.00 から保存した版も)のいちばん新しい版を、ログインしていない人に渡す。トークンは 24 バイトの乱数で、SHA-256 のハッシュだけを保存する(URL は作ったときにだけ返す)。期限は 1 時間〜30 日か無期限(`expires_at` を 9999 年にする。前の版でも期限内として読める)。回数の上限(`max_downloads`、1〜1000 回、null は上限なし)は、数えるのと同じ 1 つの UPDATE で確かめる。「止める」は期限を今にする(一覧に残る)。画面は URL と wget・curl のコマンドを出す。いくつかなら zip(`src/server/zip.ts` の `zipStream`。少しずつ作る)。URL は `/s/<トークン>/<ファイル名>`(wget などでも元の名前で保存されるように)。作るのは `library: ["edit"]`、一覧・削除は作った人(管理者はすべて)。 v02 の共有リンク(03.64.00 から、`maybeImportV02Shares`)は、トークンのハッシュの作り方も URL も同じなので、ハッシュをそのまま引き継ぐ(中身は v02 の版の SHA-256 で取り込んだファイルを探す)。
- 利用状況(`usage`、管理者以上): ライブラリの件数(配布元ごと)・アップロードした版の数と大きさ(保存先ごと)・サーバー・入れたもの・セット・メンバー・共有リンクの数。ユーザーごと(`perUser`、03.55.00 から): 登録したもの(種類ごと)・アップロードした版と大きさ・作ったセット・共有リンク・操作の記録の数(すべてと 30 日)・最後の操作。どれもこのチームの中だけを数える。

## API と API トークン

- トークンは Better Auth の apiKey(`cs_` で始まる。ハッシュだけを保存)。`metadata` にチーム(`teamId`)と範囲(`scopes`。03.57.00 から)を持たせ、作った人のそのチームでの今の権限(役割とメンバーごとの足し引き)で、範囲の中だけ動く。範囲は `read`(いつも付く)・`library`・`control`・`admin`(`src/lib/permissions.ts` の `TOKEN_SCOPES`)で、作った人の権限を超えるものは作れない(その範囲で使える権限を 1 つでも持っていれば作れる: `permsAllowScope`。編集者は library・control まで、閲覧者は read だけ。設定ファイルを足した編集者は admin も作れるが、使えるのは持っている権限の分だけ)。03.57.00 より前の版は `readOnly` だけを見て、false なら役割いっぱいで動かすので、範囲を全部選んでいないトークンには `readOnly: true` も書く(前の版に戻すと読み取りだけになる。広がるより安全。03.62.01 から。今の版は `scopes` があれば `readOnly` を見ない)。03.56 までのトークン(`scopes` なし)は、`readOnly` なら read、そうでなければすべての範囲。1 分に 120 回まで。作る・消すのはログインしてから(トークンでは作れない)。
- 確かめるのは `src/server/guard.ts` の `requireUser`・`requireTeam`。`x-api-key` か `Authorization: Bearer cs_…` があればトークンとして確かめ(`verifyApiKey`)、権限はログインと同じ `memberPerms` で見る。トークンの範囲は、処理が求める権限から決める(`scopesFor`: library の権限 → library、server の control → control、それ以外 → admin)。範囲が足りなければ断る(read だけのトークンは、権限を求める操作をすべて断る)。チームを抜けた人のトークンは使えない。Better Auth の「トークンでログインしたことにする」設定は使わない。
- 外から呼べる API(`src/server/rest.ts`、`/api/v1/…`)は、画面と同じサービスの処理を呼ぶだけ(権限の確認もそちら)。ブラウザのログインの Cookie では使わせず、トークンだけを受け付ける(ほかのサイトから呼ばれないように)。GET はクエリー、POST は JSON を受け取る。ルートの定義(`ROUTES`)には、ひとことの説明(`summary`)・要る範囲(`scope`)・POST の中身の例(`example`)を書き、`GET /api/v1` と画面の「API の説明」(`/api-docs`、curl の例つき)はここから作る(手で二重に書かない)。`tests/rest-docs.test.ts` が説明・範囲の無いもの・英訳の無いものを、`tests/api.test.ts` が範囲の無いトークンで説明どおりに断られるかを確かめる。

## 処理の一覧・個人の設定・ホーム画面に追加(03.57.00 から)

- 処理の一覧(`src/server/jobs.ts`、表 `job`、画面 `/jobs`): 時間のかかる処理を、待ち(`queued`)・実行中・成功・失敗で残す。各サービスが `jobService(deps).track(情報, 処理, 結果のまとめ)` で包む(まとめての処理は `queue` で先に待ちとして並べる)。書いているのは、サーバーへの導入・セットを入れる・セットでそろえる・ほかのサーバーにそろえる・まとめて最新にする・自動更新・予約・サーバー本体の入れ替えと戻す・ワールドのバックアップと戻す・パネルのバックアップ。状態を書けなくても処理は止めない。サーバーごとの自動更新は、何も変えなかった回は終わったあと一覧から消す(`track` の `keep`)。終わってから 30 日で消す。起動したとき(`instance.ts` の `build()`、リクエストを受ける前)に、待ち・実行中のまま残ったものを失敗にする(プロセスは 1 つの前提)。見られるのはチームのメンバー全員(サーバーを割り当てられた人は、そのサーバーのものと自分の操作だけ)。
- 途中経過(03.99.01 から。表 `job` の `progress_done`・`progress_total`・`progress_note`): `track`・`queue` は処理を `AsyncLocalStorage` の中で動かし、処理の中のどこからでも `progress(done, total, 中身)` で知らせられる(外では何もしない。引数を通さずに済む)。書くのは 1 秒に 1 回まで(done = total は必ず)。終わったときの状態を上書きしないよう、書き込みを待ってから結果を書く。知らせているのは、セットを入れる・そろえる・まとめて最新・自動更新・予約(`sets.applyTo` のアイテムごと)・保存先のファイルを移す(ファイルごと)・ワールドのバックアップ(読んだファイルの数。全部の数は分からないので total は null)。画面は `JobRow` が実行中の行に棒と「done / total · 中身」を出す(処理の画面は動いているあいだ 3 秒ごとに読み直す)。
- 裏で動かす(0.04.49 から。`jobs.start`): 処理を記録して、終わりを待たずに ID を返す(パネルが最後まで動かす。画面を閉じてもよい)。戻り値・エラーはプロセスの中に 30 分だけ覚え(`outcome`、状態を「終わった」と書く前に覚える)、画面は `jobOutcome` で終わりを待つ(`src/lib/install-bg.ts` の `waitJob`)。アドオンを入れる・更新する(`library.installStart` = `startInstallMod`。確かめ = 権限・版は先に行い、合わなければすぐエラー)は、画面のどこからでもこれを使い(`installViaJob`)、始めたら上のバーを読み直し(`jobsChanged`)、終わったら知らせを出す(`jobFinished` → `JobsButton` の `.job-toast`、body に出す)。1 つだけ入れるときは `installInto` の `steps` で段階(版を選ぶ・送る・前提)を途中経過に書く。外から呼べる API(`POST /servers/:id/addons`)は、これまでどおり終わってから返す。
- 失敗したとき(0.04.51 から): Pterodactyl・Wings が返したエラーの中身(`errors[].detail`、Wings は `error`。`ptero.ts` の `errorDetail`、1 行・300 字まで)を HTTP の番号と一緒に出す。入れる・更新するは、送る段階の失敗に「どのファイルをどこへ」を付け(`installInto`)、操作の記録にも `errors` として残す。処理の詳細は、失敗した処理の最後の途中経過を「止まった段階」として出す。`files/pull` が 5xx(Wings が配布元から取ってこられない)のときは、今回だけこのアプリが取ってきて送る(4xx は断られたと 1 時間覚える)。
- 電源の操作(`servers.power`、0.04.51 から): Wings は 1 台に 1 つずつしか受け付けず、重なると 204 を返したうえでコンソールに「another power action is currently being processed」と出すだけなので、状態が stopping のあいだの起動・再起動は送らずに 409 で理由を返す(強制停止・停止は送る。アドオンを入れる処理は電源の操作を送らない)。
- 結果のまとめ(`detail`、2 万字まで): 1 行目が見出し(一覧の行に出す)、2 行目からが詳細。行を押すと `JobDetail` のシートで全部を出す。入れる(`installDetail`: ファイル・配布元・入れ替えたファイル・前提)、セット・まとめての処理・自動更新・予約(`sets.summary`: アイテムごと)は詳細まで書く。
- 1 分ごとの処理(`startup.ts` の `minuteTasks`): 処理ごとに独立して動かし、前の回が終わっていない処理だけを飛ばす(どれかが返ってこなくても、ほかは毎回動く)。
- 個人の設定(`src/server/prefs.ts`、表 `user_pref`): 見た目(明るさ・アクセント・テーマ・背景の暗さとぼかし)をアカウントに保存し、`getAppState` で渡す。画面はアカウントの値を当て、まだ無ければブラウザの値を使ってアカウントにも保存する。背景画像(03.63.00 から。前はブラウザごと)は、元の形式・大きさのまま(15 MB まで)`saveMyBackground` で送り、`user_pref.background`(data URL。中身の先頭で PNG・JPEG・WebP・GIF か確かめる)に置く。画面は `/api/me/background?v=<変えた時刻>`(本人だけ。場所が変わるまでキャッシュ)から読む。`background_at` が null(一度も決めていない)の人は、前にブラウザに置いた背景画像をアカウントに移す。v02 の「マイ画像」(テーマ custom の `bg_file`)は `maybeImportV02Backgrounds` が一度だけ引き継ぐ(15 MB を超えるものは理由を `/data/v03/import-v02-background.json` に残す)。テーマは v02 の 8 つ(`src/lib/theme.ts` の `PRESETS`。明るさとアクセントの色も決める)と標準。背景は `body::before`(ぼかし `--bg-blur`)・`body::after`(暗さ `--bg-dim`)に置く。v02 の個人設定は `maybeImportV02Prefs` で一度だけ引き継ぐ(`/data/v03/import-v02-prefs.json`)。
- ホーム画面に追加(PWA): `public/manifest.webmanifest`・アイコン(v02 と同じ)・`public/sw.js`。サービスワーカーは画面を保存せず、つながらないときだけ `public/offline.html`(「つながっていません」)を出す。本番のビルドで、https か localhost のときだけ登録する。

## パネルの更新・Docker なしの配布・ログインを戻す(03.62.00 から。自分用の版だけ)

- 自動アップデートと「この更新の前に戻す」(`src/server/updates.ts`、v02 の `_self_update_tick`・01.24 の「アップデートの前の状態」): 版の切り替え(手でも自動でも、`updates.update` / `check`)は、先に `backups.makeFor` でパネルのバックアップを作り(PGlite のときだけ)、`versions.use` で切り替えて、{前の版・新しい版・バックアップ} を更新の記録に残す。戻す(`rollback`、`panel:manage` と `member:update`)は、そのバックアップを restore-pending に置き(`backups.restoreFor`)、版を前のものにする(イメージの版ならそれ、取ってきてあればそれ、無ければ取ってくる)。版を戻せなければ restore-pending も消す。設定・記録・自動では入れ直さない版(`skip`)は `/data/v03/panel-update.json` に置く(データベースに置くと、バックアップから戻したときに消えるため)。`startup.ts` が 6 時間ごとに `check` を呼び、新しい版を知らせ(`announcePanel`)、自動アップデートを使うなら `pickAuto`(安定版だけ / 開発版も・大型が同じ・いまより新しい・skip に無い)の版を入れて再起動する。処理の一覧に待ち・実行中のものがあれば、その回は入れない。v02 の `self_auto_update` は `maybeImportV02SelfUpdate` が一度だけ(安定版だけで)引き継ぐ。
- 版の形(03.99.03 から。`src/lib/version.ts`): 旧 `03.xx.xx`(メジャー.マイナー.修正)と、新 `0.xx.xx`(大型.メジャー.マイナー。0.04.00 から)の両方を読む。旧 `03.AA.BB` を [0, 3, AA, BB]、新 `G.MM.mm` を [G, MM, mm, 0] の数の組として比べる(`compareVersion`。文字のまま比べると `0.04.00` < `03.99.02` になるので使わない)。リリースのタグ(`versions.ts` の TAG)は `v03.xx.xx`・`v0.xx.xx`(と `dev-` 付き)を拾い、v02 の `v02.xx.xx` は拾わない。自動アップデートは大型が同じなら、メジャーが変わっても入れる(03.99.xx → 0.04.00)。ランチャー(`launcher.mjs`)・`install.sh`・`release-v03.yml`(タグ `v03.*`・`v0.*`)も両方を受け付ける。03.99.03 までのパネル・ランチャーは新しい形を読めないので、03.99.03 を経由して移る(Docker なしの配布物は、ランチャーが入れ替わらないので入れ直しが要る)。0.04.00 から VERSION は新しい形(版の上げ方は CLAUDE.md)。
- 起動のしかた: Docker は `docker/start.sh`、それ以外(Windows・macOS の配布物・Linux の `install.sh`)は `packaging/launcher.mjs`(外のパッケージを使わない Node のスクリプト)。どちらも、パネルで選んだ版(`versions/current`)を `.starting` の印を付けて起動し、前回うまく起動しなかったら入っている版に戻す。ランチャーはパネルが終了したら起動し直し(再起動 = `process.exit(0)`)、`CRAFTSHELF_APP_DIR`(入っている版の場所。`versions.ts` のイメージの版)・`CRAFTSHELF_DIST`(`installer` / `script`。利用状況の導入方法)を渡す。データの場所・ポート・`launcher.json` は v02 の launcher.py と同じ(v02 のデータがあれば取り込む)。タスクトレイ(03.64.00 から、`startTray`): Windows は同梱の `packaging/tray.ps1`(Windows PowerShell 5.1 の `NotifyIcon`。日本語を読めるよう BOM 付きの UTF-8)、macOS は `packaging/tray-macos.swift` を CI の macOS でビルドした `craftshelf-tray`(arm64 + x86_64、ad-hoc 署名)。メニューは v02 と同じ「CraftShelf を開く」「保存先フォルダを開く」「終了」。開く・フォルダは助けのプロセスが自分で行い、「終了」だけを標準出力の `quit` でランチャーに伝える(ランチャーがパネルを止める)。ランチャーが終わったら、助けのプロセスも終わる(Windows は親の PID を 2 秒ごとに見る、macOS は標準入力が閉じる)。Windows はコマンドの窓を残さないよう、ランチャーを窓の無いプロセス(`detached` + `windowsHide`、`CRAFTSHELF_BACKGROUND=1`)で動かし直し、起動を見届けてから窓を閉じる(すぐ終わったら窓を残す)。`--no-tray` でこれまでどおり(ウィンドウを閉じると止まる)。Linux は出さない(install.sh は systemd)。
- 配布物(`scripts/package.mjs`): 公式の Node.js(SHASUMS256.txt で確かめる)と `app/`(`.output`・`drizzle`・`VERSION`)・ランチャー・起動するファイル(`CraftShelf.cmd` / `CraftShelf.command` / `craftshelf.sh`)をまとめて、`craftshelf-v03-<版>-<win-x64|darwin-arm64|darwin-x64|linux-x64|linux-arm64>.zip|tar.gz` を作る。`release-v03.yml`・`image.yml` の bundle が作ってリリースに付け、SHA256SUMS にも載せる。`install.sh` は Linux のものを取ってきて `/opt/craftshelf-v03` に置き、systemd の `craftshelf`(v02 と同じ名前・ユーザー・データ `/var/lib/craftshelf`)にする。
- ログインを戻す(`src/server/owner-reset.ts`): `launcher.mjs reset-owner <メールか名前>` がデータの場所に `v03/reset-owner.json`(新しいパスワードつき)を置き、動いているパネルが 3 秒ごとに見て片付ける(PGlite は 1 つのプロセスしか開けないので、コマンドが直接データベースを書かない)。その人の two_factor・legacy_totp・passkey・session を消し、パスワードを置き換え、結果を `reset-owner-result.json` に書いて、所属するチームの操作の記録に残す。頼みごとのファイルはすぐ消し、10 分より古いものは使わない。

## これから決めること・作るもの

1. ~~CurseForge から探す、サーバーに入っている Mod の配布元を見つける~~(入れた。`library.identify` の CurseForge の `fingerprints`)
2. ~~エージェント: 登録用のトークン・通信の約束事~~(入れた。`agents.ts`・`agent-hub.ts`)。02 の Python からの切り出しは、まだ
3. 公開の準備: 利用規約・プライバシーポリシー(`/terms`・`/privacy`)・メールの送信(`mail.ts`)・見張り用の `/api/health`・セキュリティの確かめ(下)は入れた。残りは利用の上限(サービス版)・見張りのしくみ(どこから `/api/health` を見るか)

## セキュリティの確かめ(0.04.50 から)

- `.github/workflows/security.yml`(dev への push・pull request): CodeQL(`security-extended`)・`npm audit --omit=dev --audit-level=high`(本番で使うパッケージに high 以上があれば失敗)・Docker のイメージを Trivy で(HIGH・CRITICAL の直せるもの。結果は Code scanning に送り、失敗にはしない)。
- 定期の実行と Dependabot は、GitHub が既定のブランチ(いまは v02 の `main`)の設定しか読まないので、v03 が `main` になってから足す。

## ポート管理

- 画面は `/ports`(サーバーの画面の「ポート」から)。行 = サーバー(グループごと)、列 = ポートの種類。重複・範囲外と、見つかったポートは右上のベルに出す。
- 表: `port_kind`(種類・範囲・読み書きするファイルと項目・並び順)・`port_group`(グループの番号と名前・並び順)・`server_port_info`(サーバーのグループ・メモ・マシン)・`server_port`(ポート)。
- 読み取り(`src/server/ports.ts` の `scan`): Pterodactyl の割り当て(`network/allocations`)と、種類ごとの設定ファイルの項目(`files/contents`)を読む。`plugins/*/config.yml` からポートらしい項目(名前に port を含む番号)も探し、「見つかった」として聞く。
- 重複は**同じマシン(Pterodactyl のノード)の中だけ**で確かめる(`src/lib/ports.ts` の `findProblems`。画面とサーバーで同じものを使う)。
- 番号を変えると、設定ファイルのその行の番号だけを書き換える(`src/server/port-config.ts`。properties と、字下げで入れ子にする YAML・HOCON・TOML)。割り当てのポートはパネルの「ネットワーク」で変える。
- 見る: チームのメンバー全員。読み取り直す(再読込。Pterodactyl への問い合わせが多い)・種類・グループ・ポートを変える(ファイルの書き換えを含む): `server: ["update"]`。
