FROM node:24.22.2-bookworm-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

USER node
EXPOSE 3000
ENTRYPOINT ["node", "/app/node_modules/supergateway/dist/index.js"]
CMD ["--stdio", "/app/node_modules/.bin/mcp", "--outputTransport", "streamableHttp", "--stateful", "--host", "0.0.0.0", "--port", "3000", "--streamableHttpPath", "/mcp", "--healthEndpoint", "/health", "--healthCheck", "server", "--logLevel", "none"]
