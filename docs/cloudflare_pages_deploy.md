# Cloudflare Pages Deployment

The frontend is configured as a static Next.js export so Cloudflare Pages can build it from GitHub without Docker.

Cloudflare references:

- Next.js static export guide: https://developers.cloudflare.com/pages/framework-guides/nextjs/deploy-a-static-nextjs-site/
- Pages build configuration: https://developers.cloudflare.com/pages/configuration/build-configuration/
- Git integration guide: https://developers.cloudflare.com/pages/get-started/git-integration/

## Release order

1. Run `make verify`. Browser tests use only isolated fixtures. They cannot prove that live roles, storage, or workers are configured correctly.
2. For a coordinated API change, review and deploy the backend first using [the Terraform runbook](terraform_state_and_apply.md). Confirm named users are in the intended groups. Accounts without a recognized group are read-only. Direct password authentication is unavailable in a Cognito deployment.
3. Test the updated API with a named non-production account and fictional files. Check preview, corrected mapping, worker completion, viewer restrictions, approval and conflicting edits. Do not use production inventory for write tests.
4. Release the frontend through the workflow below. Verify the deployed script list matches the same workflow's export. Check sign-in and protected reads using [the live smoke test](cognito_live_smoke_test.md).
5. If a release fails, stop further deployments, restore the previous successful Pages deployment and recheck its sign-in and dashboard. Keep the compatible API in place unless it caused the incident. Never roll back access-control fixes without restricting workspace access first.

## GitHub Actions to Cloudflare Pages

The active production path is `.github/workflows/cloudflare-pages-deploy.yml`. Pushes to `main` that touch the frontend, canonical demo data, or deployment verification scripts build the static export, deploy with Wrangler, and verify the live bundle.

Configure these GitHub repository secrets:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Token with Cloudflare Pages write access. |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID. |

Manual deploys use the same workflow through `workflow_dispatch`. Every deployment run fails fast when either Cloudflare secret is missing; a skipped deployment must never be reported as successful.

Create the `otokistocksense` Pages project once in Cloudflare before the first workflow run. Normal deployments do not recreate or mutate project settings.

Current deployment:

- GitHub: https://github.com/manynames3/ott-inventory-ai
- Cloudflare Pages: https://otokistocksense.pages.dev

The production workflow pins `NEXT_PUBLIC_AUTH_MODE=cognito`, `NEXT_PUBLIC_DEMO_MODE=false`, `NEXT_PUBLIC_APP_ENV=internal`, `NEXT_PUBLIC_ENABLE_DEMO_LOGIN=false`, and `NEXT_PUBLIC_SHOW_DEMO_BANNER=false`. Repository variables configure only workspace and live service identifiers:

| Variable | Default |
| --- | --- |
| `NEXT_PUBLIC_WORKSPACE_NAME` | `Internal operations workspace` |
| `NEXT_PUBLIC_API_BASE_URL` | `https://3eorxcthij.execute-api.us-west-2.amazonaws.com` |
| `NEXT_PUBLIC_COGNITO_DOMAIN` | `https://ott-inventory-ai-mvp-636305658578.auth.us-west-2.amazoncognito.com` |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID` | `hfnqc87er9c4suqd4qgf0ppuq` |
| `NEXT_PUBLIC_COGNITO_REDIRECT_URI` | `https://otokistocksense.pages.dev/login` |
| `NEXT_PUBLIC_COGNITO_LOGOUT_URI` | `https://otokistocksense.pages.dev/login` |

The workflow deploys the static output to the existing `otokistocksense` project's `main` branch deployment.

## Local Deployment Fallback

Use this only when GitHub Actions is unavailable:

```bash
cd frontend
npm ci
NEXT_PUBLIC_DEMO_MODE=false \
NEXT_PUBLIC_APP_ENV=internal \
NEXT_PUBLIC_WORKSPACE_NAME="<Company> operations workspace" \
NEXT_PUBLIC_ENABLE_DEMO_LOGIN=false \
NEXT_PUBLIC_SHOW_DEMO_BANNER=false \
NEXT_PUBLIC_AUTH_MODE=cognito \
npm run build
npx playwright install chromium
npm run test:browser
# Use the approved environment's secret injection, not shell history.
npm run deploy:cloudflare
```

Do not enable a second automatic Pages Git integration. The checked-in `frontend/public/_headers` allowlist is specific to this workspace. When changing the API, pool or import bucket, update the exact API, authentication and regional S3 upload origins there, plus the allowed frontend origins in Terraform. Never use a wildcard for arbitrary storage accounts.

## Deployment Verification

After deploy:

```bash
FRONTEND_URL=https://otokistocksense.pages.dev \
EXPECTED_EXPORT_DIR=frontend/out \
EXPECTED_API_BASE_URL=https://3eorxcthij.execute-api.us-west-2.amazonaws.com \
EXPECTED_AUTH_MODE=cognito \
EXPECTED_APP_ENV=internal \
EXPECTED_DEMO_LOGIN=false \
node scripts/verify_live_frontend.mjs
```

Use the **exact deployed export** for this comparison. A separate rebuild can have different script names. Omit `EXPECTED_EXPORT_DIR` for an availability-only check. Run `scripts/live_smoke_test.sh` with named-account credentials supplied through a secure environment, never pasted into a terminal command.

## Backend Hosting Note

Cloudflare Pages hosts the frontend. For the low-idle hosted MVP with Cognito enabled, point `NEXT_PUBLIC_API_BASE_URL` at the API Gateway URL created by Terraform in [../infra/terraform](../infra/terraform). The FastAPI + PostgreSQL backend remains useful for local development and richer paid-pilot deployments, but it is not the default <$10/month hosting path.
