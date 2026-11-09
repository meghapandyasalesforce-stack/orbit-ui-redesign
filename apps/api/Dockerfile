# Build stage: full dependencies, Prisma client, Nest build.
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root

COPY apps/api ./apps/api
RUN npx prisma generate --schema apps/api/prisma/schema.prisma
RUN npm run build --workspace apps/api

# Runtime: production dependencies and the compiled output only.
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev --workspace apps/api --include-workspace-root

COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY apps/api/prisma ./apps/api/prisma

# The migrate CLI, taken from the build stage.
#
# `prisma` is a devDependency, so `npm ci --omit=dev` above does not install it.
# Without this the start command below falls through to fetching the CLI from
# the registry on every container start: slow where it works, and a container
# that never starts where egress is restricted — which is where production
# usually is.
COPY --from=build /app/node_modules/prisma ./node_modules/prisma

# Runs unprivileged: a compromised process should not own the filesystem.
USER node
EXPOSE 3201

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://localhost:3201/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Migrations run at start so a deploy cannot serve a schema the code does not
# expect. Called through node rather than npx: npx would reach for the registry
# if the local copy were ever missing, turning a clear failure into a hang.
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy --schema apps/api/prisma/schema.prisma && node apps/api/dist/main.js"]
