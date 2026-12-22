# syntax=docker/dockerfile:1

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
# --omit=optional also drops what only tools pull in as optional peers (typescript, @types/*),
# which --omit=dev alone keeps.
RUN npm run build && npm prune --omit=dev --omit=optional

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
# The files stay owned by root: the process can read its code but not change it.
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
