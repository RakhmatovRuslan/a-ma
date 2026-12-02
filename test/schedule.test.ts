import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isScheduleActive, localNow, resolveActivePlaylist, type ScheduleRule } from '../src/lib/schedule';
import { parseYoutubeId } from '../src/lib/youtube';

const rule = (o: Partial<ScheduleRule>): ScheduleRule => ({
  id: 'r',
  playlistId: 'p',
  startDate: null,
  endDate: null,
  startTime: '00:00',
  endTime: '23:59',
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  priority: 0,
  enabled: true,
  ...o,
});
const at = (date: string, hhmm: string, weekday: number) => {
  const [h, m] = hhmm.split(':').map(Number);
  return { date, minutes: h * 60 + m, weekday };
};

test('time window', () => {
  const r = rule({ startTime: '09:00', endTime: '12:00' });
  assert.equal(isScheduleActive(r, at('2026-12-02', '08:59', 3)), false);
  assert.equal(isScheduleActive(r, at('2026-12-02', '09:00', 3)), true);
  assert.equal(isScheduleActive(r, at('2026-12-02', '12:00', 3)), true);
  assert.equal(isScheduleActive(r, at('2026-12-02', '12:01', 3)), false);
});

test('days of week and date range', () => {
  const r = rule({ daysOfWeek: [6, 7], startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.equal(isScheduleActive(r, at('2026-12-05', '10:00', 6)), true);
  assert.equal(isScheduleActive(r, at('2026-12-04', '10:00', 5)), false);
  assert.equal(isScheduleActive(r, at('2027-01-02', '10:00', 6)), false);
});

test('window crossing midnight belongs to the start day', () => {
  const r = rule({ startTime: '22:00', endTime: '02:00', daysOfWeek: [5] }); // Friday night
  assert.equal(isScheduleActive(r, at('2026-12-04', '23:00', 5)), true);
  assert.equal(isScheduleActive(r, at('2026-12-05', '01:30', 6)), true); // Saturday 01:30 = Friday's window
  assert.equal(isScheduleActive(r, at('2026-12-05', '23:00', 6)), false);
});

test('priority and default fallback', () => {
  const rules = [rule({ id: 'a', playlistId: 'A', priority: 1 }), rule({ id: 'b', playlistId: 'B', priority: 5 })];
  assert.deepEqual(resolveActivePlaylist(rules, 'D', at('2026-12-02', '10:00', 3)), { playlistId: 'B', scheduleId: 'b' });
  assert.deepEqual(resolveActivePlaylist([], 'D', at('2026-12-02', '10:00', 3)), { playlistId: 'D', scheduleId: null });
});

test('localNow in Tashkent', () => {
  const n = localNow(new Date('2026-12-02T20:30:00Z'), 'Asia/Tashkent'); // UTC+5
  assert.deepEqual(n, { date: '2026-12-03', minutes: 90, weekday: 4 });
});

test('youtube url parsing', () => {
  for (const u of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?t=10',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'dQw4w9WgXcQ',
  ]) {
    assert.equal(parseYoutubeId(u), 'dQw4w9WgXcQ', u);
  }
  assert.equal(parseYoutubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
});
