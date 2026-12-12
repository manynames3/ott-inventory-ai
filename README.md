# StockSense AI

StockSense AI is an expiration-aware inventory decision workspace for food and CPG operations teams. It turns product, lot, order, customer, and inbound-shipment exports into reviewable FEFO priorities, waste-risk alerts, demand forecasts, reorder recommendations, and source-backed operational answers.

[Open the live application](https://otokistocksense.pages.dev) (named workspace account required)

## Product Preview

The screenshots use fictional Ottogi-style data from an explicit local demo build. Production does not expose or prefill shared credentials.

![StockSense AI operations dashboard](docs/screenshots/dashboard-command-center.jpg)

![Planner priority action queue](docs/screenshots/priority-actions.jpg)

![Data import workspace](docs/screenshots/imports-data-setup.jpg)

See [the product walkthrough](docs/product_walkthrough.md) for the query and mobile views.

## Core Workflows

- Rank stockout, reorder, expiration, and FEFO actions with an explanation and confidence note.
- Review recommendations with planner notes and server-backed approve or dismiss decisions.
- Import CSV/XLSX products, lots, customers, orders, and inbound shipments with validation and history.
- Inspect SKU and customer detail, forecast quality, system status, and audit evidence.
- Ask common operational questions through approved, row-limited views instead of arbitrary SQL.
- Manage named users and viewer, planner, approver, and admin roles through Cognito.
- Export reviewed actions, audit events, and weekly action reports.

The application does not write orders or inventory movements back to ERP. SAP and Oracle remain systems of record; StockSense is a decision and review layer over approved exports.

## Architecture

| Surface | Implementation |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript, static export, Cloudflare Pages |
| Hosted API | API Gateway, AWS Lambda, Cognito JWT authorization |
| Hosted data | Private S3 imports, DynamoDB on-demand records/materialized views |
| Local backend | FastAPI, SQLAlchemy, PostgreSQL |
| Infrastructure | Terraform with remote S3 state |
| Query layer | Deterministic templates with optional OpenAI explanation augmentation |

The hosted path is intentionally low-idle: no NAT Gateway, load balancer, RDS, or always-on application container. The local FastAPI/PostgreSQL path is retained for development and richer integration work.

Read [architecture.md](docs/architecture.md) for the runtime diagram and [the ADR index](docs/adrs/README.md) for decision records.

## Quick Start

### Docker

```bash
cp .env.example .env
docker compose up --build
docker compose exec backend python -m app.seed
```

Open:

- Frontend: [http://localhost:3000](http://localhost:3000)
- API documentation: [http://localhost:8000/docs](http://localhost:8000/docs)

Do not use the example credentials unchanged outside local development.

### Without Docker

Use [the no-Docker development guide](docs/no_docker_local_dev.md) for a local Python environment and any reachable PostgreSQL instance.

For an isolated frontend preview with no credentials or backend, use Node 22:

```bash
cd frontend
npm ci
NEXT_PUBLIC_APP_ENV=demo NEXT_PUBLIC_DEMO_MODE=true npm run dev
```

The demo never sends data to the workspace API. Live sign-in is separate and does not support embedding public credentials.

## Demo Data

The canonical fictional dataset lives in [sample_data/ottogi_demo](sample_data/ottogi_demo). It includes:

- 110 Ottogi-inspired products
- 555 inventory lots
- 50 fictional customers
- Two years of orders
- 25 inbound shipments

Regenerate it with:

```bash
PYTHONPATH=backend backend/.venv/bin/python -m app.export_ottogi_demo_csvs
```

Do not edit `frontend/public/sample_data` directly. The [build helper](frontend/sync-demo-data.mjs) generates only the five listed files for demo mode and excludes them from internal builds.

## Verification

Run the complete local suite:

```bash
make verify
# With Docker running, use a disposable PostgreSQL instance for API integration.
make test-postgres
```

Individual checks:

```bash
# Backend
backend/.venv/bin/python -m pytest backend/tests/unit

# Frontend
cd frontend
npm run lint
npm run typecheck
npm test
npm audit --audit-level=high
npx playwright install chromium
NEXT_PUBLIC_APP_ENV=internal NEXT_PUBLIC_DEMO_MODE=false npm run build
npm run test:browser

# Terraform and Lambda syntax
cd ../infra/terraform
terraform fmt -check -recursive
terraform init -backend=false
terraform validate -no-color
python3 -m py_compile lambda_src/api/index.py lambda_src/import_worker/index.py lambda_src/refresh_worker/index.py
```

GitHub Actions exercises the Lambda entrypoint with AWS clients replaced in tests, and the internal static export with Chromium and isolated API responses. These do not verify live IAM, Cognito, import workers, or customer acceptance.

## Deployment

### Frontend

Changes under `frontend/` pushed to `main` trigger [.github/workflows/cloudflare-pages-deploy.yml](.github/workflows/cloudflare-pages-deploy.yml). The workflow fails closed when Cloudflare credentials are absent, builds the internal Cognito configuration, deploys to Pages, and verifies every referenced JavaScript bundle.

See [cloudflare_pages_deploy.md](docs/cloudflare_pages_deploy.md) for repository variables and bootstrap instructions.

### AWS Backend

The live AWS stack uses imported remote Terraform state. Never apply from an uninitialized local state file.

```bash
cd infra/terraform
terraform init -backend-config=backend.hcl
terraform plan -var-file=live.auto.tfvars.example -out=tfplan
terraform apply tfplan
```

Apply only when the saved plan contains the intended in-place changes and no unexpected creates or destroys. See [terraform_state_and_apply.md](docs/terraform_state_and_apply.md).

## Security Boundaries

- Production defaults to Cognito named-user authentication and disables demo login.
- API Gateway validates JWTs before protected Lambda routes run.
- Unassigned accounts and viewers have read-only access. Planners can import, annotate and dismiss; approvers and admins can also approve, change approved actions and clear history. The hosted API checks the review revision before writing.
- Secrets belong in GitHub secrets, SSM SecureString, or an approved password manager.
- Raw imports stay in private S3 storage; the repository contains fictional sample data only.
- The low-idle stack intentionally has no AWS WAF resource. Add CloudFront or a supported API Gateway topology before introducing WAF.

## Documentation

- [Product walkthrough](docs/product_walkthrough.md)
- [Architecture](docs/architecture.md)
- [Architecture decision records](docs/adrs/README.md)
- [Internal deployment readiness](docs/internal_tool_readiness.md)
- [Self-serve pilot runbook](docs/self_serve_pilot_runbook.md)
- [User acceptance test](docs/user_acceptance_test.md)
- [Cognito live smoke test](docs/cognito_live_smoke_test.md)
- [Pilot package](docs/pilot_package/README.md)

## Repository Layout

```text
backend/            FastAPI reference app, services, migrations, and tests
frontend/           Next.js application and static Cloudflare output source
infra/terraform/    Hosted AWS resources and Lambda handlers
sample_data/        Canonical fictional import files
scripts/            Deployment and data synchronization checks
docs/               Architecture, operations, security, and pilot runbooks
```

## Current Boundaries

- Forecasting is deliberately explainable; buyer-specific promotions, holidays, and demand drivers require real-data validation.
- CSV/XLSX is the supported integration path. The SAP and Oracle classes define future adapter contracts but do not make live ERP connections.
- Recommendations require planner review and do not perform ERP writeback.
- Buyer-specific retention, SIEM forwarding, IdP federation, and contractual controls must be finalized for each deployment.
