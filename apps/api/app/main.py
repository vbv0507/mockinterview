from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.interviews import router as interviews_router
from app.api.v1.resumes import router as resumes_router
from app.core.config import CORS_ORIGINS, GEMINI_API_KEY

app = FastAPI(title="Interview Coach API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

app.include_router(resumes_router, prefix="/api/v1")
app.include_router(interviews_router, prefix="/api/v1")


@app.get("/api/v1/config")
async def public_config() -> dict[str, bool]:
    return {"user_api_key_required": not bool(GEMINI_API_KEY)}


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
