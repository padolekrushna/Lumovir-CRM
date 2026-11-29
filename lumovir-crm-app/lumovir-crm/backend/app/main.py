import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import Base, engine, SessionLocal
from .routers import auth, public, owner, centre, technician, care, portal, reports, payments, stock
from .seed import seed_demo_data

app = FastAPI(title="LUMOVIR Warranty & Service Management CRM", version="1.0.0")

FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000")
origins = [FRONTEND_URL, "http://localhost:3000", "http://localhost:5173",
           "http://localhost:8000", "http://127.0.0.1:3000", "http://127.0.0.1:8000"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup():
    Base.metadata.create_all(bind=engine)
    if os.environ.get("DEMO_MODE", "true").lower() == "true" and \
            os.environ.get("SEED_DEMO", "true").lower() == "true":
        db = SessionLocal()
        try:
            result = seed_demo_data(db)
            if result.get("seeded"):
                print("DEMO MODE: seeded demo data. Owner TOTP secret:",
                      result.get("owner_totp_secret"))
        finally:
            db.close()


@app.get("/health")
def health():
    return {"status": "ok", "service": "lumovir-crm-backend"}


@app.get("/api/v1/health")
def health_v1():
    return {"status": "ok", "service": "lumovir-crm-backend"}


for r in (auth, public, owner, centre, technician, care, portal, reports, payments, stock):
    app.include_router(r.router)
