"""Happy Code: 6-digit code, stored hashed on the complaint, plain code kept
only in process memory so the customer portal can display it (demo-labelled).
Never returned to technician/centre endpoints."""
import random
from datetime import datetime, timedelta
from ..auth import hash_otp, verify_otp_hash
from ..utils import as_naive

# complaint_id -> plain code (demo display only; process memory, never persisted)
_plain_codes: dict[int, str] = {}
MAX_ATTEMPTS = 3
BLOCK_MINUTES = 30


def generate_for(complaint, db):
    code = f"{random.randint(0, 999999):06d}"
    complaint.happy_code_hash = hash_otp(code)
    complaint.happy_code_attempts = 0
    complaint.happy_code_blocked_until = None
    _plain_codes[complaint.id] = code
    db.commit()
    return code


def plain_code(complaint_id: int):
    return _plain_codes.get(complaint_id)


def verify(complaint, code: str):
    """Returns (ok, message). Mutates attempts/block; caller commits."""
    now = datetime.utcnow()
    if complaint.happy_code_blocked_until and now < as_naive(complaint.happy_code_blocked_until):
        return False, "Happy Code is temporarily blocked after 3 wrong attempts"
    if not complaint.happy_code_hash:
        return False, "No Happy Code generated for this complaint"
    if verify_otp_hash(str(code), complaint.happy_code_hash):
        complaint.happy_code_attempts = 0
        complaint.happy_code_blocked_until = None
        return True, "verified"
    complaint.happy_code_attempts = (complaint.happy_code_attempts or 0) + 1
    if complaint.happy_code_attempts >= MAX_ATTEMPTS:
        complaint.happy_code_blocked_until = now + timedelta(minutes=BLOCK_MINUTES)
        return False, "3 wrong attempts — Happy Code blocked for 30 minutes"
    return False, f"Wrong Happy Code ({complaint.happy_code_attempts}/3 attempts)"
