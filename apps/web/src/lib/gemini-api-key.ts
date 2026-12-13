const GEMINI_API_KEY_STORAGE = "interview-coach:gemini-api-key";

export function getGeminiApiKey(): string {
  return window.sessionStorage.getItem(GEMINI_API_KEY_STORAGE) ?? "";
}

export function saveGeminiApiKey(apiKey: string): void {
  const cleaned = apiKey.trim();
  if (cleaned) {
    window.sessionStorage.setItem(GEMINI_API_KEY_STORAGE, cleaned);
  } else {
    window.sessionStorage.removeItem(GEMINI_API_KEY_STORAGE);
  }
}
