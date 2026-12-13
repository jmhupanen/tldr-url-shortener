FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY app.mjs index.html ./
COPY config/ config/
COPY models/ models/
COPY routes/ routes/
COPY public/ public/
USER node
CMD ["node", "app.mjs"]
