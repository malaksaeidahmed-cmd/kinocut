export interface ParsedCaption {
  startTime: number;
  endTime: number;
  text: string;
}

function parseTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return Number((parts[0] * 3600 + parts[1] * 60 + parts[2]).toFixed(3));
  }
  if (parts.length === 2) {
    return Number((parts[0] * 60 + parts[1]).toFixed(3));
  }
  return 0;
}

export function parseSrtOrVtt(content: string): ParsedCaption[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/^WEBVTT[^\n]*\n*/i, '')
    .trim();

  if (!normalized) return [];

  const blocks = normalized.split(/\r?\n\s*\r?\n/);
  const result: ParsedCaption[] = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;

    const [startRaw, endRaw] = lines[arrowIdx].split('-->');
    if (!startRaw || !endRaw) continue;

    const startTime = parseTimestamp(startRaw);
    const endTime = parseTimestamp(endRaw.trim().split(/\s+/)[0]);
    const text = lines
      .slice(arrowIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (text && endTime > startTime) {
      result.push({ startTime, endTime, text });
    }
  }

  return result;
}
