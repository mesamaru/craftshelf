// アプリの表(認証の表は auth-schema.ts)。変更は「足すだけ」
import { boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { member, organization, user } from "./auth-schema";

// チームが登録した Pterodactyl パネル(API キーは暗号化して保存)
export const pteroConnection = pgTable(
  "ptero_connection",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    apiKeySealed: text("api_key_sealed").notNull(),
    apiKeyHint: text("api_key_hint").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // 03.99.02 から。証明書を確かめない(自己署名の証明書のパネル。自分用の版だけ。v02 の ptero_insecure)
    insecure: boolean("insecure").notNull().default(false),
  },
  (t) => [index("ptero_connection_team_idx").on(t.teamId)],
);

// チームが管理するサーバー。kind = "ptero"(Pterodactyl に直接)/ "agent"(エージェント経由、これから)
export const server = pgTable(
  "server",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    pteroConnectionId: text("ptero_connection_id").references(() => pteroConnection.id, { onDelete: "cascade" }),
    remoteId: text("remote_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // 自動更新(03.49.00 から): 入れておくと、6 時間ごとに新しい版があれば入れる。auto_updated_at は最後に確かめた時刻
    autoUpdate: boolean("auto_update").notNull().default(false),
    autoUpdatedAt: timestamp("auto_updated_at"),
    // 新しい版の見回り(03.51.00 から): 最後に確かめた時刻と、そのとき知らせた「新しい版」の行(同じものを 2 度知らせない)
    updateCheckedAt: timestamp("update_checked_at"),
    updateNotice: text("update_notice").notNull().default(""),
    // 人数・バージョンを問い合わせるアドレス(0.04.14 から。「host」か「host:port」。空なら Pterodactyl の割り当て・127.0.0.1 から決める)
    pingAddress: text("ping_address").notNull().default(""),
    // 検証用サーバーから構成を反映する先(0.04.29 から。サーバーの ID の JSON の配列。v02 の stage_targets)
    stageTargets: text("stage_targets").notNull().default("[]"),
    // 入れ替える・外すときにプラグインの設定フォルダを退避するか(0.04.30 から。v02 の backup_config)
    backupConfig: boolean("backup_config").notNull().default(true),
  },
  (t) => [
    index("server_team_idx").on(t.teamId),
    uniqueIndex("server_ptero_remote_uq").on(t.pteroConnectionId, t.remoteId),
  ],
);

// サーバーの種類(paper・fabric など)と Minecraft のバージョン。Mod・プラグインを探すときの絞り込みに使う
export const serverProfile = pgTable("server_profile", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(),
  mcVersion: text("mc_version"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// このアプリから入れた Mod・プラグイン(どの配布元のどの版か。更新の確認に使う)
export const installedMod = pgTable(
  "installed_mod",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    projectId: text("project_id").notNull(),
    versionId: text("version_id").notNull(),
    versionNumber: text("version_number").notNull(),
    title: text("title").notNull(),
    filename: text("filename").notNull(),
    // 置き場所の種類: "plugin" は、Mod とプラグインの両方を入れられるサーバーの plugins/ に入れたもの(0.04.52 から)。"" はサーバーの種類どおり
    kind: text("kind").notNull().default(""),
    installedBy: text("installed_by").references(() => user.id, { onDelete: "set null" }),
    installedAt: timestamp("installed_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("installed_mod_server_file_uq").on(t.serverId, t.filename), index("installed_mod_server_idx").on(t.serverId)],
);

// v02 から取り込んだ人の二段階認証(v02 の秘密の値を暗号化して保存)。v03 で二段階認証を設定し直したら消す
export const legacyTotp = pgTable("legacy_totp", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  secretSealed: text("secret_sealed").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// チームのライブラリ(使う Mod・プラグインの目録)。ファイルは持たず、配布元のプロジェクトだけを記録する。
// サーバーに入れたものは自動で載る。project_type = "plugin" / "mod"(03.58.00 から "datapack" / "resourcepack" / "shader" / "modpack" も)
export const libraryItem = pgTable(
  "library_item",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    projectId: text("project_id").notNull(),
    title: text("title").notNull(),
    slug: text("slug").notNull().default(""),
    projectType: text("project_type").notNull(),
    iconUrl: text("icon_url").notNull().default(""),
    addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // 03.56.00 から。channel = 受け取る版("" = チームの既定 / release = 正式版だけ / all = ベータ・アルファも)。
    // loaders・mc_versions = 管理者が直した、動く作り・対応 MC(JSON の配列。"" = 直していない = 配布元のとおり)。
    // upstream_mc = 配布元の情報から取った対応 MC(JSON の配列)と、取った時刻 info_at(1 日ごとに取り直す)
    channel: text("channel").notNull().default(""),
    loaders: text("loaders").notNull().default(""),
    mcVersions: text("mc_versions").notNull().default(""),
    upstreamMc: text("upstream_mc").notNull().default("[]"),
    infoAt: timestamp("info_at"),
    // Modパック(03.58.00 から): 最後にセットを作った・サーバーに入れた版と、配布元のいちばん新しい版(JSON の
    // { used: { id, number }, latest: { id, number } }。"" = まだ使っていない)。新しい版を知らせるのに使う
    pack: text("pack").notNull().default(""),
    // 03.61.00 から。配布元のファイルを保存先に保存するか("" = チームの既定 / on / off)と、古い版を残す数(null = チームの既定・0 = 整理しない)
    keepFiles: text("keep_files").notNull().default(""),
    keepVersions: integer("keep_versions"),
    // 03.63.00 から。保存を有効にしたアイテムの、いちばん新しい版を保存先に取ってきた(確かめた)時刻(1 日ごと)
    savedCheckedAt: timestamp("saved_checked_at"),
    // 0.04.39 から。管理者が名前を付けた(true のあいだ、配布元から読み直しても title を上書きしない)
    titleSet: boolean("title_set").notNull().default(false),
  },
  (t) => [uniqueIndex("library_item_team_project_uq").on(t.teamId, t.source, t.projectId)],
);

// 手で決めた前提(03.56.00 から): item_id を入れるサーバーには dep_item_id も要る(配布元が前提を知らないとき)
export const libraryDep = pgTable(
  "library_dep",
  {
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    depItemId: text("dep_item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.depItemId] })],
);

// セット: ライブラリから選んだものの組み合わせ。サーバーにまとめて入れる
export const addonSet = pgTable(
  "addon_set",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // 0.04.17 から。説明(500 文字まで。v02 の sets.description)
    description: text("description").notNull().default(""),
  },
  (t) => [index("addon_set_team_idx").on(t.teamId)],
);

export const addonSetItem = pgTable(
  "addon_set_item",
  {
    setId: text("set_id").notNull().references(() => addonSet.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at").defaultNow().notNull(),
    // 03.59.00 から。この版に固定する(配布元の版の ID・アップロードしたものはファイルの ID。null = いつもサーバーに合う新しい版)
    versionId: text("version_id"),
    versionNumber: text("version_number").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.setId, t.itemId] })],
);

// ライブラリのタグ(チームの中で共有。チームはアイテムからたどる)
export const libraryTag = pgTable(
  "library_tag",
  {
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.tag] })],
);

// ライブラリのお気に入り(利用者ごと)
export const libraryFavorite = pgTable(
  "library_favorite",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

// ポート管理: 種類(表の列)。mode = group(開始番号 + グループ番号から size 個)/ fixed(from–to)/ free(自由)。
// file・key は読み書きする設定ファイルと項目(空 = 記録だけ)
export const portKind = pgTable(
  "port_kind",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mode: text("mode").notNull().default("free"),
    start: integer("start"),
    size: integer("size"),
    rangeFrom: integer("range_from"),
    rangeTo: integer("range_to"),
    proto: text("proto").notNull().default("TCP"),
    file: text("file").notNull().default(""),
    key: text("key").notNull().default(""),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("port_kind_team_idx").on(t.teamId)],
);

// ポート管理: グループ(表の行のまとまり)。number は範囲の計算に使う(例 "90")
export const portGroup = pgTable(
  "port_group",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("port_group_team_idx").on(t.teamId)],
);

// サーバーごとのポート管理の情報(グループ・メモ・どのマシンで動くか = Pterodactyl のノード・最後に読み取った時刻)
export const serverPortInfo = pgTable("server_port_info", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  groupId: text("group_id").references(() => portGroup.id, { onDelete: "set null" }),
  memo: text("memo").notNull().default(""),
  machine: text("machine").notNull().default(""),
  scannedAt: timestamp("scanned_at"),
});

// サーバーのポート。source = allocation(Pterodactyl の割り当て)/ file(設定ファイルから読んだ)/ manual(手入力)/ found(見つけて、まだ聞いている)/ adopted(見つけて管理することにしたもの)。
// ignored = 「管理から外す」を選んだもの(次の読み取りでも出さない)
export const serverPort = pgTable(
  "server_port",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    kindId: text("kind_id").references(() => portKind.id, { onDelete: "set null" }),
    port: integer("port").notNull(),
    source: text("source").notNull(),
    file: text("file").notNull().default(""),
    key: text("key").notNull().default(""),
    label: text("label").notNull().default(""),
    memo: text("memo").notNull().default(""),
    ignored: boolean("ignored").notNull().default(false),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("server_port_server_idx").on(t.serverId)],
);

// サーバーに結び付けたセット(1 台に 1 つ)。「セットでそろえる」で、足りないものを入れ、新しい版があれば更新する
export const serverSet = pgTable("server_set", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  setId: text("set_id").notNull().references(() => addonSet.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 03.87.00 から。セットを結び付けたサーバーで、アイテムごとに入れる版(セットの画面の「編集」で選ぶ)。
// version_id が null = 最新(このサーバーに合う、いちばん新しい版)/ ある = ライブラリに保存した版(配布元の版の ID か、アップロードした版の ID)。
// 行が無いアイテムは、セットで固定した版のとおり(固定していなければ最新)
export const serverSetPick = pgTable(
  "server_set_pick",
  {
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    versionId: text("version_id"),
    versionNumber: text("version_number").notNull().default(""),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.itemId] })],
);

// 操作の記録(だれが・いつ・何をしたか)。user_id が null のものは予約で動いたもの。kind は Discord に知らせる種類
export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    action: text("action").notNull(),
    target: text("target").notNull().default(""),
    detail: text("detail").notNull().default(""),
    at: timestamp("at").defaultNow().notNull(),
  },
  (t) => [index("audit_log_team_at_idx").on(t.teamId, t.at)],
);

// チームの Discord への通知(Webhook の URL は暗号化して保存)。kinds は知らせる種類の JSON の配列
export const teamNotify = pgTable("team_notify", {
  teamId: text("team_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  webhookSealed: text("webhook_sealed").notNull(),
  webhookHint: text("webhook_hint").notNull(),
  kinds: text("kinds").notNull().default("[]"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// チームの決めごと(03.52.00 から)。editor_files = 編集者にも設定ファイルを見る・直すのを許す(既定は管理者以上だけ)
export const teamOption = pgTable("team_option", {
  teamId: text("team_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  editorFiles: boolean("editor_files").notNull().default(false),
  // 03.56.00 から。受け取る版の既定(release = 正式版だけ / all = ベータ・アルファも)。アイテムごとに変えられる
  channel: text("channel").notNull().default("release"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  // 03.61.00 から。配布元のファイルを保存する(チームの既定)と、古い版を残す数(0 = 整理しない)
  keepFiles: boolean("keep_files").notNull().default(false),
  keepVersions: integer("keep_versions").notNull().default(0),
});

// お知らせ(ベル)をどこまで読んだか(利用者 × チーム。どの端末でも同じにする)
export const noticeSeen = pgTable(
  "notice_seen",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    seenAt: timestamp("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.teamId] })],
);

// チームの予約: 決めた曜日・時刻に、セットを結び付けたサーバーをそろえる(mode = sync)か、確かめるだけ(check)。
// days は曜日(0 = 日曜)の JSON の配列、time は "HH:MM"(tz の時刻)
export const teamSchedule = pgTable("team_schedule", {
  teamId: text("team_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  mode: text("mode").notNull().default("check"),
  time: text("time").notNull().default("04:00"),
  days: text("days").notNull().default("[0,1,2,3,4,5,6]"),
  tz: text("tz").notNull().default("Asia/Tokyo"),
  lastRunAt: timestamp("last_run_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// サーバーの設定ファイルの編集の履歴(保存する前の中身。そこから戻せる)
export const serverFileHistory = pgTable(
  "server_file_history",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull(),
    savedBy: text("saved_by").references(() => user.id, { onDelete: "set null" }),
    savedAt: timestamp("saved_at").defaultNow().notNull(),
  },
  (t) => [index("server_file_history_idx").on(t.serverId, t.path, t.savedAt)],
);

// サーバーごとの「更新を止める」(そろえる・予約・更新の確認で、新しい版にしない)
export const serverHold = pgTable(
  "server_hold",
  {
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    projectId: text("project_id").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.source, t.projectId] })],
);

// フォルダでつなぐサーバー(自分用の版だけ)。root_dir はパネルから見えるサーバーのフォルダ。
// 起動・停止は control = none / command(パネルの PC でコマンドを実行)/ docker(コンテナを操作)。RCON のパスワードは暗号化して保存
export const localServer = pgTable("local_server", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  rootDir: text("root_dir").notNull(),
  control: text("control").notNull().default("none"),
  startCmd: text("start_cmd").notNull().default(""),
  stopCmd: text("stop_cmd").notNull().default(""),
  container: text("container").notNull().default(""),
  rconPort: integer("rcon_port"),
  rconPasswordSealed: text("rcon_password_sealed").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// アップロードしたアドオンの保存先(自分用の版だけ)。kind = local(フォルダ。NAS をマウントしたものでもよい)/ webdav / smb。
// config は種類ごとの設定の JSON を暗号化したもの(パスワードを含むため)。active が今の保存先(チームに 1 つ)
export const storageTarget = pgTable(
  "storage_target",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    configSealed: text("config_sealed").notNull(),
    summary: text("summary").notNull().default(""),
    active: boolean("active").notNull().default(false),
    // 03.69.03 から。v02 の保存先を取り込んだもの(v02 と同じ場所を指す)。ここのファイルは、v03 では消さない(v02 のライブラリからも消えるため)
    v02: boolean("v02").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("storage_target_team_idx").on(t.teamId)],
);

// アップロードしたアドオンの版(ファイル)。storage_key は保存先の中の場所。loaders は動くサーバーの種類の JSON の配列
export const libraryFile = pgTable(
  "library_file",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id").notNull().references(() => libraryItem.id, { onDelete: "cascade" }),
    targetId: text("target_id").references(() => storageTarget.id, { onDelete: "set null" }),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    version: text("version").notNull().default(""),
    loaders: text("loaders").notNull().default("[]"),
    mcVersions: text("mc_versions").notNull().default("[]"),
    uploadedBy: text("uploaded_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // 03.61.00 から。配布元のものを保存した版は、配布元の版の ID("" = アップロードしたもの)
    upstreamVersionId: text("upstream_version_id").notNull().default(""),
    // 03.76.00 から。出どころ(src/lib/origin.ts): upload = 画面・API のアップロード / server = サーバーにあった jar を取り込んだ / upstream = 配布元から保存した / v02 = v02 から取り込んだ("" = 古い行)
    origin: text("origin").notNull().default(""),
    // 0.04.19 から。版ごとのメモ(v02 の versions.note)
    note: text("note").notNull().default(""),
  },
  (t) => [index("library_file_item_idx").on(t.itemId), index("library_file_sha_idx").on(t.sha256)],
);

// チームの CurseForge の API キー(自分用の版だけ。利用者が console.curseforge.com で作ったもの。暗号化して保存)
export const teamCurseforge = pgTable("team_curseforge", {
  teamId: text("team_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  apiKeySealed: text("api_key_sealed").notNull(),
  apiKeyHint: text("api_key_hint").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 更新で入れ替えた前の版(前の版に戻すのに使う。サーバー × 配布元 × ID の、新しい順)
export const installHistory = pgTable(
  "install_history",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    projectId: text("project_id").notNull(),
    versionId: text("version_id").notNull(),
    versionNumber: text("version_number").notNull(),
    filename: text("filename").notNull(),
    replacedAt: timestamp("replaced_at").defaultNow().notNull(),
  },
  (t) => [index("install_history_idx").on(t.serverId, t.source, t.projectId, t.replacedAt)],
);

// 共有リンク(アップロードした版を、ログインしていない人に渡す)。トークンはハッシュだけを保存する。file_ids は版の ID の JSON の配列
export const shareLink = pgTable(
  "share_link",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    name: text("name").notNull(),
    fileIds: text("file_ids").notNull(),
    filename: text("filename").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    downloads: integer("downloads").notNull().default(0),
    // ダウンロードできる回数の上限(03.55.00 から。null = 上限なし)。無期限のリンクは expires_at を 9999 年にする
    maxDownloads: integer("max_downloads"),
  },
  (t) => [uniqueIndex("share_link_token_uq").on(t.tokenHash), index("share_link_team_idx").on(t.teamId)],
);

// ユーザーごとのサーバーの割り当て(v02 の 02.23)。member_server_limit に行がある人(閲覧者・編集者)は、
// member_server で割り当てられたサーバーだけを見る・使える。管理者・オーナーはいつでもすべて
export const memberServerLimit = pgTable(
  "member_server_limit",
  {
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

export const memberServer = pgTable(
  "member_server",
  {
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId, t.serverId] })],
);

// サーバー本体(jar)を入れ替えた記録。入れ替える前の jar は old_jars に 5 つまで残し(03.53.00 までは backup_jar の 1 つだけ)、そこへ戻せる。
// size は入れ替えたときの jar の大きさ(同じなら、入れ替えたビルドのまま。サーバーを再起動するまで version_history.json は古いため)
export const serverSoftware = pgTable("server_software", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  jar: text("jar").notNull(),
  build: text("build").notNull().default(""),
  mc: text("mc").notNull().default(""),
  size: integer("size").notNull().default(0),
  backupJar: text("backup_jar").notNull().default(""),
  backupBuild: text("backup_build").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  // 03.54.00 から: サーバー本体の種類(src/lib/software.ts。空ならサーバーの種類と同じ)と、
  // 入れ替える前の jar(新しい順に 5 つまで。[{ file, build, mc, at }] の JSON。いちばん新しいものは backup_jar にも書く)
  software: text("software").notNull().default(""),
  oldJars: text("old_jars").notNull().default("[]"),
});

// サーバーのアドオンの変更の履歴(v02 の「履歴と巻き戻し」)。removed は外した・入れ替えたファイルの記録(JSON)、
// backup は外したファイルを名前を変えて残したもの(元に戻すときに名前を戻す)
export const serverChange = pgTable(
  "server_change",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull().references(() => server.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    title: text("title").notNull(),
    added: text("added").notNull().default(""),
    removed: text("removed").notNull().default(""),
    backup: text("backup").notNull().default(""),
    undone: boolean("undone").notNull().default(false),
    // 退避したプラグインの設定フォルダ(<dir>/.craftshelf-config/ の下の "<key>/<フォルダ名>"。03.49.00 から)
    configBackup: text("config_backup").notNull().default(""),
    // 入れた・外したファイルの置き場所の種類(installed_mod.kind と同じ。0.04.52 から)
    kind: text("kind").notNull().default(""),
    at: timestamp("at").defaultNow().notNull(),
  },
  (t) => [index("server_change_server_idx").on(t.serverId, t.at)],
);

// エージェント(家の中のサーバー機で動かし、外向きにつないでくる小さなプログラム)。トークンはハッシュだけを残す。
// servers はエージェントが知らせてきた、扱えるサーバー(JSON: [{ key, name, platform, mcVersion }])
export const agent = pgTable(
  "agent",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenHint: text("token_hint").notNull(),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at"),
    version: text("version").notNull().default(""),
    servers: text("servers").notNull().default("[]"),
  },
  (t) => [uniqueIndex("agent_token_uq").on(t.tokenHash), index("agent_team_idx").on(t.teamId)],
);

// エージェントのサーバー(server.kind = "agent")。key はエージェントの設定ファイルに書いたサーバーの名前
export const agentServer = pgTable("agent_server", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  agentId: text("agent_id").notNull().references(() => agent.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
});

// パネルの定期バックアップ(自分用の版だけ。03.53.00 から)。毎日 time(tz の時刻)に作り、新しい keep 個を残す。
// target_id は置き場所の保存先(null = パネルの中)。手で作るときも同じ置き場所・残す数を使う
export const backupSchedule = pgTable("backup_schedule", {
  teamId: text("team_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  time: text("time").notNull().default("04:00"),
  tz: text("tz").notNull().default("Asia/Tokyo"),
  keep: integer("keep").notNull().default(5),
  targetId: text("target_id").references(() => storageTarget.id, { onDelete: "set null" }),
  lastRunAt: timestamp("last_run_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ワールドのバックアップの設定(サーバーごと。03.53.00 から)。mode = off / daily / weekly(dow の曜日、0 = 日曜)、time は tz の時刻、
// keep は残す数。target_id は置き場所の保存先(null = パネルの中)。Pterodactyl はパネルのバックアップを使うので、置き場所は使わない
export const worldBackup = pgTable("world_backup", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("off"),
  time: text("time").notNull().default("05:00"),
  dow: integer("dow").notNull().default(0),
  tz: text("tz").notNull().default("Asia/Tokyo"),
  keep: integer("keep").notNull().default(5),
  targetId: text("target_id").references(() => storageTarget.id, { onDelete: "set null" }),
  lastRunAt: timestamp("last_run_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// サーバーごとの予約(v02 の予約同期。03.55.00 から)。mode = off / daily / weekly(dow の曜日、0 = 日曜)、time は tz の時刻。
// action = update(入っているものを最新に)/ sync(結び付けたセットでそろえる)。restart = 何か変えたら再起動する。チームの予約(team_schedule)とは別に動く
export const serverSchedule = pgTable("server_schedule", {
  serverId: text("server_id").primaryKey().references(() => server.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("off"),
  action: text("action").notNull().default("update"),
  time: text("time").notNull().default("04:00"),
  dow: integer("dow").notNull().default(0),
  tz: text("tz").notNull().default("Asia/Tokyo"),
  restart: boolean("restart").notNull().default(false),
  lastRunAt: timestamp("last_run_at"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 処理の一覧(v02 の 01.22「処理」。03.57.00 から)。時間のかかる処理(サーバーへの導入・そろえる・バックアップなど)の状態。
// state = queued(待ち)/ running(実行中)/ done(成功)/ failed(失敗)。action は操作の記録と同じ言葉。終わってから 30 日で消す
export const job = pgTable(
  "job",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
    serverId: text("server_id").references(() => server.id, { onDelete: "set null" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    target: text("target").notNull().default(""),
    state: text("state").notNull().default("running"),
    detail: text("detail").notNull().default(""),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
    // 03.99.01 から。途中経過(done / total 個目と、いまの中身)。total が null なら数が分からない
    progressDone: integer("progress_done"),
    progressTotal: integer("progress_total"),
    progressNote: text("progress_note").notNull().default(""),
  },
  (t) => [index("job_team_created_idx").on(t.teamId, t.createdAt)],
);

// 個人の設定(03.57.00 から)。theme = 見た目の JSON(明るさ・アクセント・テーマ・背景の暗さとぼかし。背景画像はブラウザごと)
export const userPref = pgTable("user_pref", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  theme: text("theme"),
  // 03.63.00 から。背景画像(data URL。15 MB まで)と、変えた時刻(画面はこれを URL に付けて読み直す)
  background: text("background"),
  backgroundAt: timestamp("background_at"),
  // 03.69.00 から。ホームのウィジェットの並び(~/lib/dash の DashLayout の JSON)
  dash: text("dash"),
  // 0.04.15 から。画面の小さな設定(~/lib/ui-prefs の UiPrefs の JSON。ライブラリの並び順など)
  ui: text("ui"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// メンバーごとに足した・引いた権限(03.60.00 から)。allow・deny は "server:control" の形の JSON の配列(~/lib/permissions の GRANTS)。
// チームのメンバー(member)ごとなので、ほかのチームには効かず、チームから外すと一緒に消える。オーナーには効かない
export const memberPerm = pgTable("member_perm", {
  memberId: text("member_id").primaryKey().references(() => member.id, { onDelete: "cascade" }),
  allow: text("allow").notNull().default("[]"),
  deny: text("deny").notNull().default("[]"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 0.04.45 から。名前(メールアドレス・ユーザー名)ごとのログインの失敗(IP ごとの制限とは別。src/server/auth.ts の LOGIN_FAILS)。
// key = "email:<小文字>" / "username:<小文字>"。first_at から 15 分のあいだの失敗の数と、待たせる時刻
export const loginFailure = pgTable("login_failure", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  firstAt: timestamp("first_at").defaultNow().notNull(),
  lockedUntil: timestamp("locked_until"),
});
