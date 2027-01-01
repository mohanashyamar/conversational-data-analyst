export function normalizeCompletionText(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/^\uFEFF/, '')
    .trim();
}

export function containsPlaceholder(text: string): boolean {
  return (
    /\b[XxNn]\b/.test(text) ||
    /<n>/i.test(text) ||
    /\{[a-z_]+\}/i.test(text) ||
    /\b(TODO|TBD|placeholder)\b/i.test(text)
  );
}
