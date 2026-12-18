FROM apify/actor-node:22 AS builder
WORKDIR /usr/src/app
RUN rm -rf ./node_modules
COPY --chown=myuser:myuser package*.json tsconfig.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY --chown=myuser:myuser src/ ./src/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM apify/actor-node:22
WORKDIR /usr/src/app
RUN rm -rf ./node_modules
COPY --chown=myuser:myuser --from=builder /usr/src/app/node_modules ./node_modules
COPY --chown=myuser:myuser --from=builder /usr/src/app/dist ./dist
COPY --chown=myuser:myuser package.json ./
COPY --chown=myuser:myuser .actor/ ./.actor/
CMD ["node", "dist/main.js"]
