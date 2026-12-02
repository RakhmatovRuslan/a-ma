/**
 * Schedule resolution. The same rules are implemented on the Android player
 * (ScheduleResolver.kt) so the device keeps working offline.
 */
export interface ScheduleRule {
  id: string;
  playlistId: string;
  startDate: string | null;
  endDate: string | null;
  startTime: string;
  endTime: string;
  daysOfWeek: number[];
  priority: number;
  enabled: boolean;
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** `now` fields are in the device's local time. weekday: ISO 1 (Mon)..7 (Sun). */
export interface LocalNow {
  date: string; // YYYY-MM-DD
  minutes: number; // minutes since midnight
  weekday: number;
}

export function isScheduleActive(rule: ScheduleRule, now: LocalNow): boolean {
  if (!rule.enabled) return false;
  const start = toMinutes(rule.startTime);
  const end = toMinutes(rule.endTime);
  const crossesMidnight = end < start;

  // For windows crossing midnight, the part after midnight belongs to the previous day.
  let effectiveDate = now.date;
  let effectiveWeekday = now.weekday;
  if (crossesMidnight && now.minutes <= end) {
    effectiveDate = shiftDate(now.date, -1);
    effectiveWeekday = now.weekday === 1 ? 7 : now.weekday - 1;
  }

  if (rule.startDate && effectiveDate < rule.startDate) return false;
  if (rule.endDate && effectiveDate > rule.endDate) return false;
  if (rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(effectiveWeekday)) return false;

  if (!crossesMidnight) return now.minutes >= start && now.minutes <= end;
  return now.minutes >= start || now.minutes <= end;
}

export function resolveActivePlaylist(
  rules: ScheduleRule[],
  defaultPlaylistId: string | null,
  now: LocalNow,
): { playlistId: string | null; scheduleId: string | null } {
  const active = rules
    .filter((r) => isScheduleActive(r, now))
    .sort((a, b) => b.priority - a.priority);
  if (active.length > 0) return { playlistId: active[0].playlistId, scheduleId: active[0].id };
  return { playlistId: defaultPlaylistId, scheduleId: null };
}

export function localNow(date: Date, timeZone: string): LocalNow {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: weekdays.indexOf(get('weekday')) + 1,
  };
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
