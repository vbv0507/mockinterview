export function formatCompanyResearchSummary(summary: string): string {
  return summary
    .split(/\r?\n/)
    .map((line) => {
      if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) return "";

      return line
        .replace(/^\s*#{1,6}\s*/, "")
        .replace(/^\s*[-*]\s+/, "• ")
        .replace(/\*\*(.*?)\*\*/g, "$1")
        .replace(/__(.*?)__/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
