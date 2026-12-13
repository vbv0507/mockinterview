from io import BytesIO
from zipfile import BadZipFile

import pymupdf
from docx import Document
from docx.opc.exceptions import PackageNotFoundError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_EXTRACTED_CHARACTERS = 150_000


class ResumeParseError(ValueError):
    pass


def parse_resume(content: bytes, extension: str) -> tuple[str, int | None]:
    if extension == ".pdf":
        text, page_count = _parse_pdf(content)
    elif extension == ".docx":
        text, page_count = _parse_docx(content), None
    else:
        raise ResumeParseError("Upload a PDF or DOCX resume.")

    if len(text) > MAX_EXTRACTED_CHARACTERS:
        raise ResumeParseError(
            "The extracted resume text is too long. Upload a shorter document."
        )

    return text, page_count


def _parse_pdf(content: bytes) -> tuple[str, int]:
    try:
        document = pymupdf.open(stream=content, filetype="pdf")
    except (pymupdf.FileDataError, pymupdf.EmptyFileError, RuntimeError) as error:
        raise ResumeParseError("The PDF could not be opened.") from error

    try:
        if document.needs_pass:
            raise ResumeParseError("Password-protected PDFs are not supported.")

        page_count = document.page_count
        text = "\n".join(page.get_text("text") for page in document)
    except RuntimeError as error:
        raise ResumeParseError("The PDF could not be read.") from error
    finally:
        document.close()

    return text.strip(), page_count


def _parse_docx(content: bytes) -> str:
    try:
        document = Document(BytesIO(content))
    except (PackageNotFoundError, BadZipFile) as error:
        raise ResumeParseError("The DOCX file could not be opened.") from error

    sections = [paragraph.text for paragraph in document.paragraphs if paragraph.text]
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                sections.append(" | ".join(cells))

    return "\n".join(sections).strip()
