PYTHON ?= $(shell command -v python3.12 || command -v python3.11 || command -v python3)
BACKEND_VENV ?= backend/.venv

.PHONY: setup-backend test-backend test-postgres test-lambda test-frontend audit-frontend test-terraform verify

setup-backend:
	$(PYTHON) -m venv $(BACKEND_VENV)
	$(BACKEND_VENV)/bin/python -m pip install --upgrade pip "setuptools>=84.1.0"
	$(BACKEND_VENV)/bin/pip install -r backend/requirements.txt

test-backend: setup-backend
	$(BACKEND_VENV)/bin/python -m pytest backend/tests/unit

test-postgres: setup-backend
	TEST_PYTHON="$(abspath $(BACKEND_VENV))/bin/python" node scripts/test_postgres.mjs

test-lambda:
	$(PYTHON) -m py_compile infra/terraform/lambda_src/api/index.py infra/terraform/lambda_src/import_worker/index.py infra/terraform/lambda_src/refresh_worker/index.py

test-frontend:
	cd frontend && npm ci && npm run lint && npm run typecheck && npm test
	cd frontend && npx playwright install chromium
	cd frontend && NEXT_PUBLIC_DEMO_MODE=false NEXT_PUBLIC_APP_ENV=internal NEXT_PUBLIC_AUTH_MODE=cognito npm run build
	cd frontend && npm run test:browser

audit-frontend:
	cd frontend && npm audit --audit-level=high

test-terraform:
	cd infra/terraform && terraform fmt -check -recursive && terraform init -backend=false && terraform validate -no-color

verify: test-backend test-lambda test-frontend audit-frontend test-terraform
