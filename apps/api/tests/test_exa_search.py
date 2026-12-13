import json

import pytest

from app.services import exa_search


class FakeResponse:
    def __init__(self, payload: dict):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def read(self, _size: int) -> bytes:
        return json.dumps(self.payload).encode()


def test_search_uses_server_key_and_filters_results_to_supported_sites(
    monkeypatch,
) -> None:
    monkeypatch.setattr(exa_search, "EXA_API_KEY", "server-key")
    requests = []

    def fake_urlopen(request, timeout):
        requests.append(request)
        request_body = json.loads(request.data)
        domain = request_body["includeDomains"][0]
        assert timeout == 20
        return FakeResponse(
            {
                "results": [
                    {
                        "title": f"Interview on {domain}",
                        "url": f"https://{domain}/discussion",
                        "highlights": ["Candidate described an interview round."],
                    },
                    {
                        "title": "Lookalike domain",
                        "url": f"https://{domain}.attacker.example/post",
                        "highlights": ["This must be discarded."],
                    },
                ]
            }
        )

    monkeypatch.setattr(exa_search, "urlopen", fake_urlopen)

    results = exa_search.search_company_interviews(
        "Acme", "Backend engineering position"
    )

    assert len(requests) == 3
    assert all(request.full_url == exa_search.EXA_SEARCH_URL for request in requests)
    assert all(request.get_method() == "POST" for request in requests)
    assert all(
        {
            name.lower(): value for name, value in request.header_items()
        }["authorization"]
        == "Bearer server-key"
        for request in requests
    )
    assert [
        json.loads(request.data)["includeDomains"][0] for request in requests
    ] == [
        "leetcode.com",
        "reddit.com",
        "geeksforgeeks.org",
    ]
    assert all(
        "Acme" in json.loads(request.data)["query"] for request in requests
    )
    assert all(
        "Backend engineering position" in json.loads(request.data)["query"]
        for request in requests
    )
    assert all(json.loads(request.data)["type"] == "lite" for request in requests)
    assert {result.source.domain for result in results} == {
        "leetcode.com",
        "reddit.com",
        "geeksforgeeks.org",
    }
    assert all(result.source.url.startswith("https://") for result in results)
    assert all("attacker" not in result.source.url for result in results)


def test_search_requires_server_api_key(monkeypatch) -> None:
    monkeypatch.setattr(exa_search, "EXA_API_KEY", "")

    with pytest.raises(
        exa_search.CompanyResearchNotConfiguredError,
        match="EXA_API_KEY",
    ):
        exa_search.search_company_interviews("Acme", "Backend role")
