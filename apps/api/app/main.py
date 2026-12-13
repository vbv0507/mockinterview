from math import isfinite

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.interviews import router as interviews_router
from app.api.v1.resumes import router as resumes_router
from app.core.config import CORS_ORIGINS, GEMINI_API_KEY
from app.core.rate_limit import InMemoryRateLimiter

app = FastAPI(title="Interview Coach API", version="0.1.0")
rate_limiter = InMemoryRateLimiter(limit=5, window_seconds=600)
rate_limited_paths = {
    "/api/v1/interviews/plan",
    "/api/v1/interviews/live-token",
    "/api/v1/interviews/evaluate",
}

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    expose_headers=["Retry-After"],
)

app.include_router(resumes_router, prefix="/api/v1")
app.include_router(interviews_router, prefix="/api/v1")


@app.middleware("http")
async def limit_gemini_requests(request: Request, call_next):
    if request.method == "POST" and request.url.path in rate_limited_paths:
        location_header = request.headers.get("x-rate-limit-location")
        if not location_header:
            return JSONResponse(
                status_code=428,
                content={
                    "detail": "Location permission is required for Gemini-backed interview requests."
                },
            )
        try:
            if len(location_header) > 80:
                raise ValueError
            latitude_text, longitude_text = location_header.split(",", maxsplit=1)
            latitude = float(latitude_text)
            longitude = float(longitude_text)
            if (
                not isfinite(latitude)
                or not isfinite(longitude)
                or not -90 <= latitude <= 90
                or not -180 <= longitude <= 180
            ):
                raise ValueError
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"detail": "A valid latitude and longitude are required."},
            )

        client_ip = request.client.host if request.client else "unknown"
        location_cell = f"{round(latitude, 3):.3f},{round(longitude, 3):.3f}"
        rate_limit_key = f"{client_ip}:{location_cell}:{request.url.path}"
        retry_after = rate_limiter.retry_after(rate_limit_key)
        if retry_after:
            return JSONResponse(
                status_code=429,
                content={
                    "detail": "Rate limit reached. Try again after the current 10-minute window."
                },
                headers={"Retry-After": str(retry_after)},
            )

    return await call_next(request)


@app.get("/api/v1/config")
async def public_config() -> dict[str, bool]:
    return {"user_api_key_required": not bool(GEMINI_API_KEY)}


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
