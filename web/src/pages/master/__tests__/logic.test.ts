import { describe, expect, it } from 'vitest';
import * as fx from '@/test/fixtures';
import {
  buildDates,
  changedFields,
  defaultTimesFromHours,
  isOvernight,
  spanMinutes,
  validateBreakRules,
  validateOpeningHours,
  validateSchedule,
  validateShiftTimes,
  validateWaves,
} from '../components/validation';
import { asDeadlineRule, changedKeys, createdKeys, draftFrom, draftPatch, draftToCreate, newDraft, validateDraft } from '../serviceTypes/model';
import { polygonBounds, toZonePolygon, unionBounds, vertexCount } from '../zones/zoneUtils';

describe('shift helpers', () => {
  const hours = fx.depot.opening_hours; // mon 06:00–22:00, sat 07:00–15:00, other days closed

  it('suggests a 9-hour shift from the first opening time, capped at closing time', () => {
    expect(defaultTimesFromHours(hours, '2026-10-05')).toEqual({ start: '06:00', end: '15:00' }); // Monday
    expect(defaultTimesFromHours(hours, '2026-10-05', 8 * 60)).toEqual({ start: '06:00', end: '14:00' });
    expect(defaultTimesFromHours(hours, '2026-10-10')).toEqual({ start: '07:00', end: '15:00' }); // Saturday closes 15:00
  });

  it('falls back to another open weekday, then to 08:00 without opening hours', () => {
    expect(defaultTimesFromHours(hours, '2026-10-07')).toEqual({ start: '06:00', end: '15:00' }); // Wednesday closed → Monday
    expect(defaultTimesFromHours({}, '2026-10-05')).toEqual({ start: '08:00', end: '17:00' });
    expect(defaultTimesFromHours(null, '')).toEqual({ start: '08:00', end: '17:00' });
  });

  it('validates shift times (overnight allowed, at most 16 h, start ≠ end)', () => {
    expect(validateShiftTimes('22:00', '05:00')).toEqual({});
    expect(isOvernight('22:00', '05:00')).toBe(true);
    expect(spanMinutes('22:00', '05:00')).toBe(7 * 60);
    expect(validateShiftTimes('08:00', '08:00')).toEqual({ end_time: 'master.shifts.sameStartEnd' });
    expect(validateShiftTimes('06:00', '05:00')).toEqual({ end_time: 'master.shifts.tooLong' });
    expect(validateShiftTimes('', '24:00')).toEqual({ start_time: 'master.val.timeInvalid', end_time: 'master.val.timeInvalid' });
  });

  it('builds bulk dates from a range and a weekday filter', () => {
    expect(buildDates('2026-10-05', '2026-10-11', [])).toHaveLength(7);
    expect(buildDates('2026-10-05', '2026-10-18', ['mon', 'sat'])).toEqual(['2026-10-05', '2026-10-10', '2026-10-12', '2026-10-17']);
    expect(buildDates('2026-10-10', '2026-10-05', [])).toEqual([]);
  });
});

describe('editor validators', () => {
  it('flags overlapping and inverted opening intervals', () => {
    expect(
      validateOpeningHours({
        mon: [
          { open: '08:00', close: '12:00' },
          { open: '11:00', close: '15:00' },
        ],
        tue: [{ open: '10:00', close: '09:00' }],
      }),
    ).toEqual({ 'mon.1': 'master.hours.overlap', 'tue.0': 'master.hours.closeBeforeOpen' });
  });

  it('requires the wave cut-off before the start and unique names', () => {
    expect(
      validateWaves([
        { name: 'Pagi', cutoff: '07:00', start: '07:00' },
        { name: 'pagi', cutoff: '09:00', start: '10:00' },
      ]),
    ).toEqual({ '0.cutoff': 'master.waves.cutoffAfterStart', '1.name': 'master.waves.duplicateName' });
  });

  it('checks break windows against their duration', () => {
    expect(validateBreakRules([{ name: 'Siang', earliest_start: '12:00', latest_end: '12:20', duration_min: 30, weekdays: [] }])).toEqual({
      '0.duration_min': 'master.breaks.windowTooShort',
    });
  });

  it('accepts overnight zone schedules but not equal times', () => {
    expect(validateSchedule([{ weekdays: [], start: '22:00', end: '05:00' }])).toEqual({});
    expect(validateSchedule([{ weekdays: [], start: '06:00', end: '06:00' }])).toEqual({ '0.end': 'master.zones.sameStartEnd' });
  });

  it('diffs by JSON value', () => {
    expect(changedFields({ a: 1, b: [1, 2], c: { x: 1 } }, { a: 1, b: [1, 2, 3], c: { x: 1 } })).toEqual({ b: [1, 2, 3] });
  });
});

describe('SLA matrix model', () => {
  const express = fx.serviceTypes[1];

  it('patches only changed fields and rebuilds the deadline rule for its kind', () => {
    const d = draftFrom(express);
    expect(draftPatch(express, d)).toEqual({});
    expect(draftPatch(express, { ...d, deadline_kind: 'within_hours', deadline_hours: 6 })).toEqual({ deadline_rule: { kind: 'within_hours', hours: 6 } });
    expect(draftPatch(express, { ...d, deadline_kind: 'customer_window' })).toEqual({ deadline_rule: { kind: 'customer_window' } });
    expect(draftPatch(express, { ...d, required_skills: ['fragile', 'fragile'], color: '#E11D48' })).toEqual({ required_skills: ['fragile'] });
  });

  it('validates a new row', () => {
    const errors = validateDraft({ ...newDraft(0), code: 'Express!', priority: 11, color: 'red', deadline_kind: 'next_day', deadline_by: '' }, true, []);
    expect(errors).toEqual({
      code: 'master.sla.codeInvalid',
      name_id: 'common.required',
      name_en: 'common.required',
      'deadline_rule.by': 'master.val.timeInvalid',
      priority: 'master.sla.priorityRange',
      color: 'master.sla.colorInvalid',
    });
    expect(validateDraft({ ...newDraft(0), code: 'express', name_id: 'A', name_en: 'B' }, true, ['express'])).toEqual({ code: 'master.sla.codeTaken' });
    expect(validateDraft({ ...draftFrom(express), deadline_kind: 'within_hours', deadline_hours: 200 }, false, [])).toEqual({
      'deadline_rule.hours': 'master.sla.hoursRange',
    });
  });

  it('builds the full POST body', () => {
    const body = draftToCreate({ ...newDraft(2), code: ' kilat ', name_id: ' Kilat ', name_en: 'Flash' });
    expect(body.code).toBe('kilat');
    expect(body.name_id).toBe('Kilat');
    expect(body.deadline_rule).toEqual({ kind: 'same_day', by: '21:00' });
  });

  it('diffs history snapshots in matrix order, ignoring audit metadata', () => {
    const before = { priority: 2, lateness_penalty_per_min: 1000, version: 4, updated_at: 'a', code: 'express' };
    const after = { priority: 1, lateness_penalty_per_min: 1500, version: 5, updated_at: 'b', code: 'express' };
    expect(changedKeys(before, after)).toEqual(['lateness_penalty_per_min', 'priority']);
    expect(createdKeys({ priority: 1, code: 'x', name: 'X', version: 1 })).toEqual(['code', 'priority']);
    expect(asDeadlineRule({ kind: 'within_hours', hours: 4 })).toEqual({ kind: 'within_hours', hours: 4 });
    expect(asDeadlineRule({ kind: 'same_day' })).toBeNull();
  });
});

describe('zone helpers', () => {
  it('counts distinct vertices and computes bounds', () => {
    const z = fx.zones[0].polygon;
    expect(vertexCount(z)).toBe(4);
    expect(vertexCount({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1]]] })).toBe(3);
    expect(vertexCount(null)).toBe(0);
    expect(polygonBounds(z)).toEqual([
      [107.58, -6.9],
      [107.6, -6.89],
    ]);
    expect(unionBounds([polygonBounds(z), null, polygonBounds(fx.zones[1].polygon)])).toEqual([
      [107.58, -6.9],
      [107.63, -6.88],
    ]);
    expect(toZonePolygon({ type: 'Polygon', bbox: [0, 0, 1, 1], coordinates: [[[1, 2, 3], [4, 5]]] })).toEqual({ type: 'Polygon', coordinates: [[[1, 2], [4, 5]]] });
  });
});
