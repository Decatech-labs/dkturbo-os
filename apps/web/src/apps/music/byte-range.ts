export function parseByteRange(value: string | null, size: number) {
  if (!value || !value.startsWith('bytes=') || value.includes(',')) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size <= 0) return false;

  const first = match[1];
  const last = match[2];
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || start >= size || start > end) return false;
  return { start, end };
}
