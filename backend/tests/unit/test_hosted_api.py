"""Exercise the deployed Lambda entrypoint without contacting AWS."""

import importlib.util
import json
from pathlib import Path
from unittest.mock import Mock, patch

import pytest
from botocore.exceptions import ClientError


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("COGNITO_USER_POOL_ID", "test")
    monkeypatch.setenv("AWS_DYNAMODB_IMPORTS_TABLE", "test")
    monkeypatch.setenv("AWS_S3_RAW_IMPORT_BUCKET", "test-bucket")
    monkeypatch.setenv("AWS_S3_IMPORT_PREFIX", "imports/incoming/")
    path = Path(__file__).resolve().parents[3] / "infra/terraform/lambda_src/api/index.py"
    spec = importlib.util.spec_from_file_location("hosted_api", path)
    module = importlib.util.module_from_spec(spec)
    with patch("boto3.client", side_effect=lambda *args, **kwargs: Mock()):
        spec.loader.exec_module(module)
    module._audit_event = Mock()
    module.dynamodb.get_item.return_value = {}
    return module


def call(api, path, role=None, body=None):
    ctx = {"http": {"method": "GET" if body is None else "POST"}}
    if role is not None:
        claims = {"sub": "staff-id", "email": "staff@example.com", "cognito:groups": [role]}
        ctx["authorizer"] = {"jwt": {"claims": claims}}
    return api.handler({"rawPath": "/api/" + path, "requestContext": ctx, "body": json.dumps(body)}, None)


@pytest.mark.parametrize("path", ["dashboard", "products", "sku/example", "import/requirements", "action-reviews"])
def test_no_record_access_before_login(api, path):
    assert call(api, path)["statusCode"] == 401
    assert not api.dynamodb.mock_calls
    assert not api.ssm.mock_calls
    assert call(api, "auth/login", body={})["statusCode"] == 403


@pytest.mark.parametrize("role", ["viewer", "unrecognized"])
@pytest.mark.parametrize("path", ["uploads/presign", "import-preview", "imports/commit", "action-reviews",
                                  "action-reviews/clear", "admin/users", "admin/tenant"])
def test_read_only(api, role, path):
    assert call(api, path, role, {})["statusCode"] == 403
    assert not api.s3.mock_calls and not api.dynamodb.mock_calls and not api.cognito.mock_calls
    assert json.loads(call(api, "auth/me", role)["body"])["user"]["role"] == "viewer"


def test_admin_permissions(api):
    assert call(api, "admin/users", "planner")["statusCode"] == 403
    assert call(api, "admin/users/staff-id/role", "admin", {"role": "planner"})["statusCode"] == 403
    assert call(api, "admin/users/staff%40example.com/disable", "admin", {})["statusCode"] == 403
    assert call(api, "admin/users/other/role", "admin", {"role": "typo"})["statusCode"] == 400
    assert not api.cognito.mock_calls


def test_review_decisions(api):
    data = {"action_key": "one", "status": "accepted", "expected_revision": None}
    assert call(api, "action-reviews", "planner", data)["statusCode"] == 403
    assert call(api, "action-reviews", "planner", dict(data, status="dismissed"))["statusCode"] == 400
    assert call(api, "action-reviews", "planner", dict(data, status="open", note="a" * 501))["statusCode"] == 400
    saved = call(api, "action-reviews", "approver", data)
    assert saved["statusCode"] == 200
    row = json.loads(saved["body"])["row"]
    assert row["revision"] and row["approved_by"] == "staff@example.com"
    args = api.dynamodb.put_item.call_args.kwargs
    assert args["ConditionExpression"] == "attribute_not_exists(pk)"
    api.dynamodb.get_item.return_value = {"Item": args["Item"]}
    assert call(api, "action-reviews", "planner", dict(data, status="open"))["statusCode"] == 403
    assert call(api, "action-reviews", "approver", data)["statusCode"] == 409
    assert api.dynamodb.put_item.call_count == 1
    api.dynamodb.put_item.side_effect = ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "PutItem")
    result = call(api, "action-reviews", "approver", dict(data, expected_revision=row["revision"]))
    assert result["statusCode"] == 409
    assert api.dynamodb.put_item.call_args.kwargs["ExpressionAttributeValues"][":original"] == args["Item"]["data"]
    assert api._audit_event.call_count == 1


def test_review_cursor_cannot_choose_partition(api):
    api.dynamodb.query.return_value = {"Items": [], "LastEvaluatedKey": {"sk": {"S": "next"}}}
    page = call(api, "action-reviews", "viewer")
    assert json.loads(page["body"])["next_cursor"] == "next"
    event = {"queryStringParameters": {"cursor": "example", "pk": "other"}}
    api._action_reviews(event)
    assert api.dynamodb.query.call_args.kwargs["ExclusiveStartKey"] == {
        "pk": {"S": api._action_reviews_pk()}, "sk": {"S": "example"}
    }


def test_preview_is_scoped_and_unique(api):
    data = {"entity": "products", "filename": "rows.csv", "mode": "preview"}
    api.s3.generate_presigned_url.return_value = "https://example.com"
    keys = [json.loads(call(api, "uploads/presign", "planner", data)["body"])["key"] for _ in range(2)]
    assert keys[0] != keys[1]
    assert keys[0].startswith("imports/preview/products/")
    with pytest.raises(ValueError):
        api._read_staged_rows("customers", "test-bucket", keys[0])
    api.s3.get_object.assert_not_called()


def test_remapped_import_validated_before_write(api):
    api._read_staged_rows = Mock(return_value=[{"id": "A", "name": "Store", "region": "NY", "channel": "Retail"}])
    normalize = Mock(return_value=([], ["Invalid record"]))
    api._worker_helpers = Mock(return_value=(None, normalize, Mock()))
    body = {"entity": "customers", "bucket": "test-bucket", "key": "test",
            "mapping": {"customer_id": "id", "name": "name", "region": "region", "channel": "channel"}}
    assert call(api, "imports/commit", "planner", body)["statusCode"] == 400
    assert normalize.call_args.args[1][0]["customer_id"] == "A"
    api.s3.put_object.assert_not_called()
