FROM --platform=$BUILDPLATFORM node:24-alpine AS engine
WORKDIR /app/engine
COPY engine/package.json engine/package-lock.json ./
RUN npm ci
COPY engine ./
RUN npm run build && npm prune --omit=dev

FROM --platform=$BUILDPLATFORM node:24-alpine AS web
COPY --from=engine /app/engine /app/engine
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN npm run build

FROM --platform=$BUILDPLATFORM node:24-alpine AS server
COPY --from=engine /app/engine /app/engine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server ./
# The server loads pdf-lib's ES modules; its other builds are 25 MB of copies.
RUN npm run build && npm prune --omit=dev \
  && cd node_modules/@cantoo/pdf-lib && rm -rf cjs src ts3.4 dist/*.js dist/*.map

FROM node:24-alpine
ENV NODE_ENV=production DATA_DIR=/data
RUN mkdir /data && chown node:node /data
WORKDIR /app/server
COPY --from=engine /app/engine/package.json /app/engine/package.json
COPY --from=engine /app/engine/dist /app/engine/dist
COPY --from=engine /app/engine/schema /app/engine/schema
COPY --from=engine /app/engine/node_modules /app/engine/node_modules
COPY --from=server /app/server/package.json ./
COPY --from=server /app/server/node_modules ./node_modules
COPY --from=server /app/server/build ./build
COPY --from=server /app/server/migrations ./migrations
COPY --from=server /app/server/fonts ./fonts
COPY --from=web /app/web/dist/web/browser /app/web/dist/web/browser
USER node
EXPOSE 3000
CMD ["node", "build/index.js"]
