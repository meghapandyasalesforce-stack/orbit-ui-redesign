FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
RUN npm ci --workspace apps/web --include-workspace-root

COPY apps/web ./apps/web

# Baked in at build time: NEXT_PUBLIC_* values are compiled into the bundle,
# which is exactly why no secret may ever carry that prefix.
ARG NEXT_PUBLIC_API_URL=http://localhost:3201
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build --workspace apps/web

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace apps/web --include-workspace-root

COPY --from=build /app/apps/web/.next ./apps/web/.next
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/apps/web/next.config.js ./apps/web/

USER node
EXPOSE 3200
CMD ["npm", "run", "start", "--workspace", "apps/web"]
