# UR GO Core backend image for PolyScope X. Build from the repository root:
#   docker build -f polyscopex/Dockerfile -t ur-go-core:0.1.0 .
# NOT built in the development environment (no Docker daemon was available).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json tsconfig.json ./
COPY shared shared
COPY core core
COPY ai ai
COPY robot robot
COPY knowledge knowledge
COPY server server
COPY simulator simulator
RUN npm install --no-audit --no-fund --ignore-scripts && npx tsc -p tsconfig.json

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY server/web ./dist/server/web
COPY package.json .
ENV NODE_ENV=production UR_GO_PLATFORM=polyscopex
EXPOSE 8765
USER node
CMD ["node", "dist/server/main.js"]
