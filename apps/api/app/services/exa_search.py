import json
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from app.core.config import EXA_API_KEY
from app.schemas.interviews import CompanyResearchSource

EXA_SEARCH_URL = "https://api.exa.ai/search"
SUPPORTED_EXPERIENCE_DOMAINS = (
    "leetcode.com",
    "reddit.com",
    "geeksforgeeks.org",
)


class CompanyResearchNotConfiguredError(RuntimeError):
    pass


class CompanyResearchError(RuntimeError):
    pass


@dataclass(frozen=True)
class CompanyExperienceResult:
    source: CompanyResearchSource
    snippets: tuple[str, ...]


def search_company_interviews(
    company_name: str,
    job_description: str,
) -> list[CompanyExperienceResult]:
    if not EXA_API_KEY:
        raise CompanyResearchNotConfiguredError(
            "Company research is not configured. Set EXA_API_KEY on the API server."
        )

    safe_company_name = " ".join(company_name.replace('"', " ").split())
    role_context = " ".join(job_description.replace('"', " ").split())[:300]
    query = (
        "Find candidate-reported interview experiences, rounds, and questions "
        f"for {safe_company_name}. Job context: {role_context}"
    )
    results: list[CompanyExperienceResult] = []
    seen_urls: set[str] = set()
    for domain in SUPPORTED_EXPERIENCE_DOMAINS:
        request_body = {
            "query": query,
            "type": "lite",
            "numResults": 2,
            "includeDomains": [domain],
            "contents": {"highlights": True},
        }
        request = Request(
            EXA_SEARCH_URL,
            data=json.dumps(request_body).encode("utf-8"),
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
                "Authorization": f"Bearer {EXA_API_KEY}",
            },
            method="POST",
        )

        try:
            with urlopen(request, timeout=20) as response:
                body = response.read(2_000_001)
        except HTTPError as error:
            if error.code == 401:
                raise CompanyResearchError(
                    "Exa Search rejected the API key (HTTP 401). Check EXA_API_KEY."
                ) from error
            if error.code == 402:
                raise CompanyResearchError(
                    "Exa Search has no available credits (HTTP 402). Check your Exa dashboard."
                ) from error
            raise CompanyResearchError(
                f"Exa Search request failed (HTTP {error.code})."
            ) from error
        except (URLError, TimeoutError, OSError) as error:
            raise CompanyResearchError(
                "Could not connect to Exa Search. Please try again."
            ) from error

        if len(body) > 2_000_000:
            raise CompanyResearchError(
                "Exa Search returned an unexpectedly large response."
            )

        try:
            payload = json.loads(body)
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise CompanyResearchError(
                "Exa Search returned an invalid response."
            ) from error

        items = payload.get("results") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise CompanyResearchError(
                "Exa Search returned an unexpected response format."
            )

        for item in items:
            if not isinstance(item, dict):
                continue
            result_url = item.get("url")
            if not isinstance(result_url, str) or len(result_url) > 2_000:
                continue

            parsed_url = urlparse(result_url)
            host = (parsed_url.hostname or "").lower().removeprefix("www.")
            if (
                parsed_url.scheme != "https"
                or not (host == domain or host.endswith(f".{domain}"))
                or result_url in seen_urls
            ):
                continue

            highlights = item.get("highlights")
            clean_highlights = (
                tuple(
                    highlight.strip()[:1_200]
                    for highlight in highlights
                    if isinstance(highlight, str) and highlight.strip()
                )[:3]
                if isinstance(highlights, list)
                else ()
            )
            if not clean_highlights:
                continue

            title = item.get("title")
            seen_urls.add(result_url)
            results.append(
                CompanyExperienceResult(
                    source=CompanyResearchSource(
                        title=(
                            title.strip()
                            if isinstance(title, str) and title.strip()
                            else host
                        )[:200],
                        domain=host,
                        url=result_url,
                    ),
                    snippets=clean_highlights,
                )
            )

    return results
