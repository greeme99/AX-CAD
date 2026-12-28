"""12/28: playbook progress kept with the account, so the same ticks show on every PC and browser.

The playbooks page sends only the cases that changed: {"cases": {"T-1": [0, 2], "T-2": []}}. A case
with no items is dropped. Sending changes, not the whole record, keeps two open browsers from
undoing each other's ticks on other cases.
"""

from typing import Annotated, Any

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from backend.api.auth import CurrentUser, Db
from backend.api.common import ApiError, body
from backend.db.models import PlaybookProgress

router = APIRouter()
MAX_CASES = 500  # all playbooks hold ~50 cases; the cap only stops a runaway client
CaseId = Annotated[str, Field(pattern=r"^[A-Z]{1,3}-\d{1,3}$")]
Items = Annotated[list[Annotated[int, Field(ge=0, le=99)]], Field(max_length=100)]


class ProgressPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cases: Annotated[dict[CaseId, Items], Field(max_length=MAX_CASES)]


def _out(row: PlaybookProgress | None) -> dict[str, Any]:
    if row is None:
        return {"progress": {}, "updated_at": None}
    return {"progress": row.progress, "updated_at": row.updated_at}


@router.get("/api/me/playbook-progress")
def get_progress(user: CurrentUser, db: Db) -> Any:
    return body(_out(db.get(PlaybookProgress, user.user_id)))


@router.patch("/api/me/playbook-progress")
def patch_progress(req: ProgressPatch, user: CurrentUser, db: Db) -> Any:
    # one row per user: create it if missing, then lock it so two tabs' changes both land
    db.execute(insert(PlaybookProgress).values(user_id=user.user_id).on_conflict_do_nothing())
    row = db.scalar(
        select(PlaybookProgress).where(PlaybookProgress.user_id == user.user_id).with_for_update()
    )
    assert row is not None
    merged = dict(row.progress)
    for case_id, items in req.cases.items():
        if items:
            merged[case_id] = sorted(set(items))
        else:
            merged.pop(case_id, None)
    if len(merged) > MAX_CASES:
        raise ApiError(422, "TOO_MANY_CASES", "Too many playbook cases")
    row.progress = merged
    row.updated_at = func.now()
    db.commit()
    db.refresh(row)
    return body(_out(row))
