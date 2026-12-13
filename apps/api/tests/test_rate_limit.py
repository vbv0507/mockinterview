from fastapi.testclient import TestClient

from app.api.v1 import interviews as interview_routes
from app.main import app
from app.core.rate_limit import InMemoryRateLimiter


def test_rate_limiter_blocks_requests_until_window_expires() -> None:
    limiter = InMemoryRateLimiter(limit=2, window_seconds=10)

    assert limiter.retry_after("192.0.2.10", now=100) == 0
    assert limiter.retry_after("192.0.2.10", now=101) == 0
    assert limiter.retry_after("192.0.2.10", now=102) == 8
    assert limiter.retry_after("192.0.2.10", now=110) == 0


def test_rate_limit_is_tracked_separately_per_ip() -> None:
    limiter = InMemoryRateLimiter(limit=1, window_seconds=10)

    assert limiter.retry_after("192.0.2.10", now=100) == 0
    assert limiter.retry_after("192.0.2.10", now=101) == 9
    assert limiter.retry_after("192.0.2.11", now=101) == 0


def test_rate_limit_is_separate_for_each_endpoint() -> None:
    limiter = InMemoryRateLimiter(limit=1, window_seconds=10)

    assert limiter.retry_after("192.0.2.10:/plan", now=100) == 0
    assert limiter.retry_after("192.0.2.10:/plan", now=101) == 9
    assert limiter.retry_after("192.0.2.10:/live-token", now=101) == 0


def test_gemini_endpoint_returns_429_after_five_requests(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.main.rate_limiter",
        InMemoryRateLimiter(limit=5, window_seconds=600),
    )
    monkeypatch.setattr(
        interview_routes, "create_live_token", lambda _api_key: "temporary-token"
    )
    client = TestClient(app)

    responses = [
        client.post(
            "/api/v1/interviews/live-token",
            json={"api_key": "test-key"},
            headers={"X-Rate-Limit-Location": "37.7749,-122.4194"},
        )
        for _ in range(6)
    ]

    assert [response.status_code for response in responses] == [
        200,
        200,
        200,
        200,
        200,
        429,
    ]
    assert responses[-1].headers["retry-after"]


def test_gemini_endpoint_requires_valid_location(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.main.rate_limiter",
        InMemoryRateLimiter(limit=5, window_seconds=600),
    )
    client = TestClient(app)

    missing_location = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key"},
    )
    invalid_location = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key"},
        headers={"X-Rate-Limit-Location": "91,-181"},
    )

    assert missing_location.status_code == 428
    assert invalid_location.status_code == 400


def test_location_cell_is_part_of_the_rate_limit_key(monkeypatch) -> None:
    monkeypatch.setattr(
        "app.main.rate_limiter",
        InMemoryRateLimiter(limit=1, window_seconds=600),
    )
    monkeypatch.setattr(
        interview_routes, "create_live_token", lambda _api_key: "temporary-token"
    )
    client = TestClient(app)

    first_location = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key"},
        headers={"X-Rate-Limit-Location": "37.7749,-122.4194"},
    )
    same_location = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key"},
        headers={"X-Rate-Limit-Location": "37.7749,-122.4194"},
    )
    other_location = client.post(
        "/api/v1/interviews/live-token",
        json={"api_key": "test-key"},
        headers={"X-Rate-Limit-Location": "37.7800,-122.4194"},
    )

    assert first_location.status_code == 200
    assert same_location.status_code == 429
    assert other_location.status_code == 200
