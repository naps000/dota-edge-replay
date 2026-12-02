#!/usr/bin/env bash
# Static deploy of dist/ (models and data live in the git-ignored public/a/... folder, so we deploy the build, not git).
set -euo pipefail
app=$(cd "$(dirname "$0")/.." && pwd); cd "$app"
npm run build
node -e "const c=require('./vercel.json');delete c.buildCommand;delete c.outputDirectory;require('fs').writeFileSync('dist/vercel.json',JSON.stringify(c,null,1))"
mkdir -p dist/.vercel && cp .vercel/project.json dist/.vercel/ 2>/dev/null || true
cd dist && npx vercel deploy --prod --yes ${VERCEL_SCOPE:+--scope $VERCEL_SCOPE}
