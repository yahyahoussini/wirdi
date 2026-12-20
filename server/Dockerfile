# The Wirdi server with the built web app inside.
# Build from the repository root, so the web build in dist/web can be copied in:
#   docker build -f server/Dockerfile -t wirdi-server .
# The server needs no packages: only Node 24 and the files below.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=8787 \
    WIRDI_DATA=/data \
    APP_DIR=/app/dist/web

WORKDIR /app
COPY server/package.json server/package.json
COPY server/src server/src
COPY server/public server/public
COPY server/public-admin server/public-admin

# The built web app, when there is one (npm run build makes dist/web). Without it the server still
# runs and shows a one-line page at "/".
RUN --mount=type=bind,source=.,target=/context \
    mkdir -p /app/dist/web /data \
    && if [ -d /context/dist/web ]; then cp -R /context/dist/web/. /app/dist/web/; fi \
    && chown -R node:node /data

# Not root: the server only needs to read its files and write its database.
USER node
VOLUME /data
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "server/src/healthcheck.js"]
CMD ["node", "server/src/main.js"]
