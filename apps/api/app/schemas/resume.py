from pydantic import BaseModel


class ResumeParseResponse(BaseModel):
    file_name: str
    resume_text: str
    character_count: int
    page_count: int | None
