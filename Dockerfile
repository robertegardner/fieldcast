FROM node:22-alpine

RUN apk add --no-cache ffmpeg android-tools

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

COPY server ./server
COPY public ./public
COPY dist ./dist

RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" >/dev/null || exit 1'

CMD ["node", "server/index.js"]
