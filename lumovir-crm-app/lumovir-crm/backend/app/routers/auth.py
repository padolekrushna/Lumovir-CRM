import os
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from .. import models
from ..auth import (create_access_token, generate_otp, hash_otp, verify_otp_hash,
                    verify_password, verify_totp, totp_uri)
from ..database import get_db
from ..deps import get_current_user, CurrentUser
from ..utils import log_activity, as_naive

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
DEMO_MODE = os.environ.get("DEMO_MODE", "true").lower() == "true"

# Customer OTPs: in-memory (mobile -> (code_hash, expires_at)). Demo only; no SMS gateway.
_customer_otps: dict[str, tuple[str, datetime]] = {}


class StaffLogin(BaseModel):
    identifier: str
    password: str


class VerifyOtp(BaseModel):
    identifier: str
    otp: str
    totp_code: str | None = None


class CustomerOtpReq(BaseModel):
    mobile: str


class CustomerVerify(BaseModel):
    mobile: str
    otp: str


def _staff_response(user):
    return {"id": user.id, "name": user.name, "email": user.email,
            "role": user.role, "centre_id": user.centre_id}


@router.post("/staff/login")
def staff_login(body: StaffLogin, db: Session = Depends(get_db)):
    user = db.query(models.StaffUser).filter(
        (models.StaffUser.email == body.identifier) | (models.StaffUser.name == body.identifier)).first()
    if not user or not verify_password(body.password, user.password_hash):
        log_activity(db, body.identifier, "unknown", "Failed staff login attempt")
        raise HTTPException(401, "Invalid identifier or password")
    if user.is_blocked:
        raise HTTPException(403, "User is blocked")
    code = generate_otp()
    db.add(models.StaffOtp(staff_id=user.id, otp_hash=hash_otp(code),
                           expires_at=datetime.utcnow() + timedelta(minutes=10)))
    db.commit()
    log_activity(db, user.name, user.role, "Staff login OTP generated", related_type="staff_user", related_id=user.id)
    resp = {"requires_otp": True}
    if DEMO_MODE:
        resp["demo_otp"] = code
        resp["message"] = "Demo — no SMS sent"
    return resp


@router.post("/staff/verify-otp")
def staff_verify_otp(body: VerifyOtp, db: Session = Depends(get_db)):
    user = db.query(models.StaffUser).filter(
        (models.StaffUser.email == body.identifier) | (models.StaffUser.name == body.identifier)).first()
    if not user:
        raise HTTPException(401, "Invalid identifier or OTP")
    otp_row = db.query(models.StaffOtp).filter_by(staff_id=user.id, used=False).order_by(
        models.StaffOtp.created_at.desc()).first()
    if not otp_row or datetime.utcnow() > as_naive(otp_row.expires_at) or not verify_otp_hash(body.otp, otp_row.otp_hash):
        log_activity(db, user.name, user.role, "Failed OTP verification", related_type="staff_user", related_id=user.id)
        raise HTTPException(401, "Invalid or expired OTP")
    otp_row.used = True
    if user.role == "owner":
        if not user.totp_secret:
            raise HTTPException(400, "Owner TOTP is not set up — use /auth/staff/totp-setup first")
        if not body.totp_code or not verify_totp(user.totp_secret, body.totp_code):
            raise HTTPException(401, "Invalid TOTP code (owner 2FA required)")
    db.commit()
    token = create_access_token({"sub": str(user.id), "role": user.role, "centre_id": user.centre_id})
    log_activity(db, user.name, user.role, "Staff login successful", related_type="staff_user", related_id=user.id)
    return {"access_token": token, "token_type": "bearer", "user": _staff_response(user)}


@router.post("/staff/totp-setup")
def totp_setup(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role != "owner":
        raise HTTPException(403, "Owner only")
    staff = db.query(models.StaffUser).filter_by(id=user.id).first()
    return {"otpauth_url": totp_uri(staff.totp_secret, staff.email) if staff.totp_secret else None,
            "message": "Demo — use your authenticator app with the seeded secret",
            "totp_secret_set": bool(staff.totp_secret)}


@router.post("/customer/request-otp")
def customer_request_otp(body: CustomerOtpReq):
    code = generate_otp()
    _customer_otps[body.mobile] = (hash_otp(code), datetime.utcnow() + timedelta(minutes=10))
    resp = {"requires_otp": True}
    if DEMO_MODE:
        resp["demo_otp"] = code
        resp["message"] = "Demo — no SMS sent"
    return resp


@router.post("/customer/verify-otp")
def customer_verify_otp(body: CustomerVerify):
    entry = _customer_otps.get(body.mobile)
    if not entry or datetime.utcnow() > entry[1] or not verify_otp_hash(body.otp, entry[0]):
        raise HTTPException(401, "Invalid or expired OTP")
    del _customer_otps[body.mobile]
    token = create_access_token({"sub": f"cust:{body.mobile}", "role": "customer", "mobile": body.mobile})
    return {"access_token": token, "token_type": "bearer",
            "user": {"mobile": body.mobile, "role": "customer"}}


@router.post("/logout")
def logout(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    log_activity(db, user.name, user.role, "Logout")
    return {"ok": True}


@router.get("/me")
def me(user: CurrentUser = Depends(get_current_user)):
    return {"id": user.id, "name": user.name, "email": user.email,
            "role": user.role, "centre_id": user.centre_id, "mobile": user.mobile}
