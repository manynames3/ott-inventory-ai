# Cognito Live Smoke Test

Use this after Terraform applies the Cognito/API Gateway path.

## Preconditions

- `enable_cognito_auth=true`
- Cloudflare Pages is configured with:
  - `NEXT_PUBLIC_AUTH_MODE=cognito`
  - `NEXT_PUBLIC_API_BASE_URL=<api_gateway_url>`
  - `NEXT_PUBLIC_COGNITO_DOMAIN=<cognito_domain>`
  - `NEXT_PUBLIC_COGNITO_CLIENT_ID=<cognito_user_pool_client_id>`
  - `NEXT_PUBLIC_COGNITO_REDIRECT_URI=https://otokistocksense.pages.dev/login`
  - `NEXT_PUBLIC_COGNITO_LOGOUT_URI=https://otokistocksense.pages.dev/login`
- Cognito users exist for planner, approver, and optionally admin.

## Test Users

Use buyer-safe pilot identities such as:

- `<planner_email>` in group `planner`
- `<approver_email>` in group `approver`
- `<admin_email>` in group `admin`

Share passwords only through a password manager or one-time secure handoff. Do not commit pilot credentials or enable shared demo login in production.

## CLI Smoke Test

Get Terraform outputs:

```bash
cd infra/terraform
USER_POOL_ID="$(terraform output -raw cognito_user_pool_id)"
CLIENT_ID="$(terraform output -raw cognito_user_pool_client_id)"
API_URL="$(terraform output -raw api_gateway_url)"
```

Fetch the ID token used by this workspace:

```bash
: "${PLANNER_EMAIL:?Set PLANNER_EMAIL to the named planner user}"
: "${PLANNER_PASSWORD:?Set PLANNER_PASSWORD through a secure shell session}"
TOKEN="$(aws cognito-idp initiate-auth \
  --auth-flow USER_PASSWORD_AUTH \
  --client-id "$CLIENT_ID" \
  --auth-parameters "USERNAME=$PLANNER_EMAIL,PASSWORD=$PLANNER_PASSWORD" \
  --query 'AuthenticationResult.IdToken' \
  --output text)"
```

Confirm identity:

```bash
curl -sS -H "Authorization: Bearer $TOKEN" "$API_URL/api/auth/me"
```

Expected planner result:

```json
{"user":{"username":"<planner_email>","tenant_id":"default","role":"planner","can_approve_actions":false}}
```

Confirm approver authorization by repeating the token step with `<approver_email>` and checking `can_approve_actions: true`.

## Browser Smoke Test

1. Open `https://otokistocksense.pages.dev/login`.
2. Enter a named planner user's credentials and choose Enter workspace.
3. Use Company sign-in only when testing the hosted identity-provider flow.
4. Confirm Dashboard, Query, Imports, Actions, Validation, Reports, Audit, Status, and Security load without `Backend API is not reachable`.
5. Confirm the planner's approval control is disabled.
6. Sign out and sign in as approver.
7. In an isolated test workspace, approve a test action and confirm Reports reflects it. Do not modify production decisions for a smoke test.

## Common Failures

- `401` from API Gateway: token audience or issuer does not match Terraform outputs.
- CORS error: Pages origin is missing from `allowed_origins`.
- Token exchange failure: Cognito callback/logout URLs do not include the Pages login URL.
- Planner can approve: user is in `approver` or `admin` group, or group claim mapping is wrong.
