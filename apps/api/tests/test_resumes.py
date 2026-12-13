from io import BytesIO

import pymupdf
from docx import Document
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def make_docx() -> bytes:
    document = Document()
    document.add_paragraph("Python developer with five years of experience.")
    buffer = BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def make_pdf() -> bytes:
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text((72, 72), "Frontend engineer with React experience.")
    content = document.tobytes()
    document.close()
    return content


def test_parse_docx_resume() -> None:
    response = client.post(
        "/api/v1/resumes/parse",
        files={
            "file": (
                "resume.docx",
                make_docx(),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["file_name"] == "resume.docx"
    assert "Python developer" in result["resume_text"]
    assert result["character_count"] == len(result["resume_text"])
    assert result["page_count"] is None


def test_parse_pdf_resume() -> None:
    response = client.post(
        "/api/v1/resumes/parse",
        files={"file": ("resume.pdf", make_pdf(), "application/pdf")},
    )

    assert response.status_code == 200
    result = response.json()
    assert "Frontend engineer" in result["resume_text"]
    assert result["page_count"] == 1


def test_reject_unsupported_file_type() -> None:
    response = client.post(
        "/api/v1/resumes/parse",
        files={"file": ("resume.txt", b"resume text", "text/plain")},
    )

    assert response.status_code == 415


def test_reject_unreadable_docx() -> None:
    response = client.post(
        "/api/v1/resumes/parse",
        files={"file": ("resume.docx", b"not a docx", "application/octet-stream")},
    )

    assert response.status_code == 400


def test_reject_resume_over_10_mb() -> None:
    response = client.post(
        "/api/v1/resumes/parse",
        files={
            "file": (
                "resume.docx",
                b"x" * (10 * 1024 * 1024 + 1),
                "application/octet-stream",
            )
        },
    )

    assert response.status_code == 413
