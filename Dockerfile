# ビルドの段階は、ビルドする機械の CPU のまま動かす(--platform=$BUILDPLATFORM)。出来たもの(.output)は JS と wasm だけで
# CPU に依らない(パネルの版の切り替え・Docker なしの配布でも、同じ一式をどの CPU でも使っている)ので、arm64 のイメージでも
# npm ci・npm run build をエミュレーション(QEMU)で動かさない(前に arm64 のビルドが「rendering chunks」で長く止まったため)。
# 実行用の段階は npm を動かさず、出来たものを写すだけ
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
# 既定は自分用の版(CRAFTSHELF_MODE=self)。データは /data/v03 に置く(v02 のデータと同じ /data を使える)。
# v02 と同じくコンテナの中は 8080 番。v02 の /data は root の持ち物なので、自分用の版は root のまま動かす
# (サービス版は docker-compose.service.yml で node ユーザーにする)
ENV NODE_ENV=production PORT=8080 MIGRATIONS_DIR=/app/drizzle DATA_DIR=/data CRAFTSHELF_MODE=self
COPY --from=build /src/.output ./.output
COPY --from=build /src/drizzle ./drizzle
COPY VERSION ./
# ログインを戻すコマンド(docker exec craftshelf node /app/launcher.mjs reset-owner <メールアドレスか名前>)
COPY packaging/launcher.mjs ./
COPY docker/start.sh /usr/local/bin/craftshelf-start
VOLUME /data
# サービス版の一時ファイル(代わりに送るときの最大 300 MB など)の置き場所。docker-compose.service.yml がボリュームをつなぎ、TMPDIR にする
# (/tmp はメモリの tmpfs なので大きいファイルを置かない)。node ユーザーでも書けるよう、だれでも書けて他人のものは消せない形にする
RUN mkdir -m 1777 /var/tmp/craftshelf
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
# パネルで選んだ版(/data/v03/versions)があればそれを起動する
CMD ["sh", "/usr/local/bin/craftshelf-start"]
