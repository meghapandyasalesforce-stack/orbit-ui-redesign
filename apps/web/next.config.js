/**
 * Plain JavaScript, deliberately, while the rest of the app is TypeScript.
 *
 * Next loads this file at **start**, not only at build. When it is
 * `next.config.ts` and `typescript` is absent — which is exactly the case in a
 * production image installed with `--omit=dev` — Next installs TypeScript from
 * the npm registry on boot. That turns container startup into a network call,
 * writes into node_modules as the unprivileged runtime user, and pulls a
 * version that is not in the lockfile.
 *
 * The JSDoc annotation keeps the same editor type-checking the .ts file gave,
 * so nothing is lost by not compiling it.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
};

module.exports = nextConfig;
