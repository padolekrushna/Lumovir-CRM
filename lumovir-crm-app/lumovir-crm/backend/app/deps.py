from dataclasses import dataclass
from typing import Optional
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from . import models
from .auth import decode_token
from .database import get_db

bearer = HTTPBearer(auto_error=False)


@dataclass
class CurrentUser:
    id: Optional[int] = None
    name: str = ""
    email: Optional[str] = None
    role: str = ""
    centre_id: Optional[int] = None
    mobile: Optional[str] = None


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer),
                     db: Session = Depends(get_db)) -> CurrentUser:
    if not credentials:
        raise HTTPException(401, "Not authenticated")
    try:
        payload = decode_token(credentials.credentials)
    except Exception:
        raise HTTPException(401, "Invalid or expired token")
    role = payload.get("role")
    sub = str(payload.get("sub", ""))
    if role == "customer":
        mobile = payload.get("mobile") or sub.replace("cust:", "")
        return CurrentUser(id=None, name=mobile, role="customer", mobile=mobile)
    try:
        staff_id = int(sub)
    except (TypeError, ValueError):
        raise HTTPException(401, "Invalid token subject")
    staff = db.query(models.StaffUser).filter_by(id=staff_id).first()
    if not staff:
        raise HTTPException(401, "User not found")
    if staff.is_blocked:
        raise HTTPException(403, "User is blocked")
    return CurrentUser(id=staff.id, name=staff.name, email=staff.email,
                       role=staff.role, centre_id=staff.centre_id,
                       mobile=staff.mobile)


def require_role(*roles):
    def _check(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if user.role not in roles:
            raise HTTPException(403, f"Role '{user.role}' is not allowed here")
        return user
    return _check


def assert_centre_access(user: CurrentUser, centre_id):
    """centre_admin / technician may only touch their own centre. Owner sees all.
    A record with no centre yet (unassigned complaint) is owner-only: a centre
    must never be able to act on it just because the check had nothing to compare."""
    if user.role in ("centre_admin", "technician"):
        if centre_id is None:
            raise HTTPException(403, "This record is not assigned to any service centre yet")
        if user.centre_id != centre_id:
            raise HTTPException(403, "Cross-centre access is not allowed")


def assert_complaint_access(user: CurrentUser, complaint: models.Complaint):
    if user.role == "owner" or user.role == "customer_care":
        return
    if user.role == "centre_admin":
        assert_centre_access(user, complaint.centre_id)
        return
    if user.role == "technician":
        if complaint.technician_id != user.id:
            raise HTTPException(403, "This job is not assigned to you")
        return
    raise HTTPException(403, "Not allowed")


def owner_only(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if user.role != "owner":
        raise HTTPException(403, "Owner only")
    return user
