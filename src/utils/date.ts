const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_UTC_DAY = 86_400_000;

export function todayUtcIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function parseUtcIsoDateToDayNumber(iso: string): number {
  if (!isValidIsoDate(iso)) {
    throw new Error(`Invalid UTC ISO date string: '${iso}' (expected YYYY-MM-DD)`);
  }
  const [year, month, day] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_UTC_DAY);
}

export function dayNumberToUtcIsoDate(dayNumber: number): string {
  if (!Number.isInteger(dayNumber)) {
    throw new Error(`Day number must be an integer, got: ${dayNumber}`);
  }
  return new Date(dayNumber * MS_PER_UTC_DAY).toISOString().slice(0, 10);
}

export function addDaysUtc(iso: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new Error(`Days offset must be an integer, got: ${days}`);
  }
  return dayNumberToUtcIsoDate(parseUtcIsoDateToDayNumber(iso) + days);
}

export function diffDaysUtc(fromIso: string, toIso: string): number {
  return parseUtcIsoDateToDayNumber(toIso) - parseUtcIsoDateToDayNumber(fromIso);
}
