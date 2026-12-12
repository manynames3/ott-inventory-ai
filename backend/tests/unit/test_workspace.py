from pathlib import Path

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


@pytest.fixture
def workspace(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2]))
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    from app import main
    from app.models import Base

    monkeypatch.setattr(main, "AUDIT_EVENTS", [])
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield main, session
    engine.dispose()


def test_local_history_and_export(workspace):
    app, db = workspace
    db.add(app.Product(sku="ABC", name="=2+2", category="Test", case_size=1, shelf_life_days=12))
    db.commit()
    app._record_audit_event("import_completed", "products", "staff", {"rows_imported": 1})
    history = app.import_history(db=db)
    assert history["rows"][0]["rows_imported"] == 1
    assert len(history["checklist"]) == 5
    assert history["checklist"][0]["status"] == "complete"
    exported = app.export_csv("products", db, {"sub": "staff"})
    assert b"ABC,'=2+2,Test,1,12" in exported.body
    assert app.AUDIT_EVENTS[-1]["action"] == "export_downloaded"


def test_local_role_and_revision_checks(workspace):
    app, db = workspace
    with pytest.raises(HTTPException) as denied:
        app.require_editor({"role": "viewer"})
    assert denied.value.status_code == 403
    request = app.ActionReviewRequest(action_key="ABC", status="open", expected_revision=None)
    planner = {"sub": "staff", "role": "planner"}
    approver = {"sub": "manager", "role": "approver"}
    first = app.upsert_action_review(request, None, db, planner)["row"]
    assert first["revision"] == app.list_action_reviews(db)["rows"][0]["revision"]
    with pytest.raises(HTTPException) as conflict:
        app.upsert_action_review(request, None, db, planner)
    assert conflict.value.status_code == 409
    request.expected_revision = first["revision"]
    request.status = "accepted"
    approved = app.upsert_action_review(request, None, db, approver)["row"]
    request.expected_revision = approved["revision"]
    request.status = "open"
    with pytest.raises(HTTPException) as locked:
        app.upsert_action_review(request, None, db, planner)
    assert locked.value.status_code == 403
