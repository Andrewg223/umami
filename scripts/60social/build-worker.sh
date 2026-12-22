#!/bin/sh
set -eu

export DATABASE_URL=postgresql://127.0.0.1:1/unused
export SKIP_BUILD_GEO=1 DISABLE_TELEMETRY=1 NEXT_TELEMETRY_DISABLED=1

# Give Turbopack Prisma's standalone WASM module. The default Node generator
# remains in prisma/schema.prisma for Docker, Vercel and local development.
mkdir -p src/generated
sed -e 's|"../src/generated/prisma"|"./prisma"|' \
    -e '/^[[:space:]]*engineType = "client"$/a\
  runtime    = "workerd"
' prisma/schema.prisma > src/generated/worker.prisma

pnpm exec prisma generate --schema src/generated/worker.prisma
pnpm exec npm-run-all build:tracker build:recorder build:geo build:openapi build:packages build:app

# Turbopack's WASM loader traces the Prisma CLI's compilers for every database.
# OpenNext turns traced WASM into imports. Keep the generated app chunks and
# omit the CLI's binaries, which are used only by prisma generate and migrate.
node --input-type=module <<'JS'
import { globSync, readFileSync, writeFileSync } from 'node:fs';

const cliWasm = /(?:^|\/)node_modules\/prisma\/build\/[^/]+\.wasm$/;
for (const path of globSync(['.next/*.nft.json', '.next/server/**/*.nft.json'])) {
  const trace = JSON.parse(readFileSync(path, 'utf8'));
  const files = trace.files.filter(file => !cliWasm.test(file));
  if (files.length !== trace.files.length) {
    writeFileSync(path, JSON.stringify({ ...trace, files }));
  }
}
JS

pnpm exec opennextjs-cloudflare build --skipNextBuild --config wrangler.60social-preview.jsonc
