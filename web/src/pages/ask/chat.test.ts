import { describe, expect, it } from 'vitest';
import {
  answerFromResponse,
  buildHistory,
  cellKind,
  compactJson,
  HISTORY_MAX_CHARS,
  HISTORY_MAX_MESSAGES,
  isRecordArray,
  newTurnId,
  parseStoredTurns,
  plainAnswer,
  prettyJson,
  serializeTurns,
  STORED_TURNS_MAX,
  tableColumns,
  validateQuestion,
  type ChatTurn,
} from './chat';

const AT = '2026-10-05T03:00:00Z';
const done = (id: string, q: string, a: string): ChatTurn => ({
  id,
  question: q,
  askedAt: AT,
  status: 'done',
  answer: { text: a, source: 'gemini', toolCalls: [], at: AT },
  error: null,
});

describe('ask ops history', () => {
  it('sends previous answered turns as user/assistant pairs and skips failed ones', () => {
    const turns: ChatTurn[] = [
      done('1', 'Q1', 'A1'),
      { id: '2', question: 'Q2', askedAt: AT, status: 'error', answer: null, error: 'x' },
      done('3', 'Q3', 'A3'),
      { id: '4', question: 'Q4', askedAt: AT, status: 'pending', answer: null, error: null },
    ];
    expect(buildHistory(turns)).toEqual([
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1' },
      { role: 'user', content: 'Q3' },
      { role: 'assistant', content: 'A3' },
    ]);
  });

  it('keeps the newest messages within the server limits', () => {
    const many = Array.from({ length: 15 }, (_, i) => done(String(i), `Q${i}`, `A${i}`));
    const h = buildHistory(many);
    expect(h).toHaveLength(HISTORY_MAX_MESSAGES);
    expect(h[0]).toEqual({ role: 'user', content: 'Q5' });
    expect(h[h.length - 1]).toEqual({ role: 'assistant', content: 'A14' });
    const long = buildHistory([done('x', 'q', 'a'.repeat(HISTORY_MAX_CHARS + 50))]);
    expect(long[1].content).toHaveLength(HISTORY_MAX_CHARS);
  });

  it('validates the question length like the server schema', () => {
    expect(validateQuestion(' a ')).toBe('short');
    expect(validateQuestion('ok')).toBeNull();
    expect(validateQuestion('x'.repeat(1001))).toBe('long');
  });
});

describe('ask ops storage', () => {
  it('round-trips turns and marks in-flight questions as interrupted', () => {
    const turns: ChatTurn[] = [done('1', 'Q1', 'A1'), { id: '2', question: 'Q2', askedAt: AT, status: 'pending', answer: null, error: null }];
    const back = parseStoredTurns(serializeTurns(turns));
    expect(back[0]).toEqual(turns[0]);
    expect(back[1]).toEqual({ id: '2', question: 'Q2', askedAt: AT, status: 'error', answer: null, error: null, interrupted: true });
  });

  it('ignores corrupt or foreign content', () => {
    expect(parseStoredTurns(null)).toEqual([]);
    expect(parseStoredTurns('{bad json')).toEqual([]);
    expect(parseStoredTurns('{"a":1}')).toEqual([]);
    const mixed = JSON.stringify([
      { id: 1, question: 'q', askedAt: AT, status: 'done' },
      { id: 'a', question: 'q', askedAt: AT, status: 'done', answer: { text: 5 } },
      { id: 'b', question: 'q', askedAt: AT, status: 'weird' },
      { id: 'c', question: 'q', askedAt: AT, status: 'done', answer: { text: 'ok', source: 'evil', toolCalls: [{ name: 'get_live_status' }, 'x'] } },
    ]);
    const parsed = parseStoredTurns(mixed);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].answer).toEqual({ text: 'ok', source: 'fallback', toolCalls: [{ name: 'get_live_status', args: null, result: null }], at: AT });
  });

  it('caps the number of stored turns', () => {
    const many = Array.from({ length: STORED_TURNS_MAX + 5 }, (_, i) => done(String(i), 'q', 'a'));
    const back = parseStoredTurns(serializeTurns(many));
    expect(back).toHaveLength(STORED_TURNS_MAX);
    expect(back[0].id).toBe('5');
  });

  it('normalises a server response', () => {
    const a = answerFromResponse({ answer: 'Halo', source: 'gemini', tool_calls: [{ name: 't', args: { x: 1 }, result: [] }] }, AT);
    expect(a).toEqual({ text: 'Halo', source: 'gemini', toolCalls: [{ name: 't', args: { x: 1 }, result: [] }], at: AT });
    const broken = answerFromResponse({ answer: 'Hi', source: 'fallback', tool_calls: null as unknown as [] }, AT);
    expect(broken.toolCalls).toEqual([]);
  });

  it('creates unique turn ids', () => {
    expect(newTurnId()).not.toBe(newTurnId());
  });
});

describe('answer and data rendering helpers', () => {
  it('renders Markdown-ish answers as clean plain text', () => {
    expect(plainAnswer('## Ringkasan\r\n**Eko** paling sering terlambat.\n- satu\n* dua\n__penting__')).toBe(
      'Ringkasan\nEko paling sering terlambat.\n• satu\n• dua\npenting',
    );
    expect(plainAnswer('<b>tetap teks</b>')).toBe('<b>tetap teks</b>');
  });

  it('detects tables and their columns', () => {
    const rows = [{ driver: 'D1', late: 3 }, { driver: 'D2', failed: 1 }];
    expect(isRecordArray(rows)).toBe(true);
    expect(isRecordArray([])).toBe(false);
    expect(isRecordArray([1, 2])).toBe(false);
    expect(isRecordArray({ a: 1 })).toBe(false);
    expect(tableColumns(rows)).toEqual(['driver', 'late', 'failed']);
    expect(tableColumns([{ a: 1, b: 2, c: 3 }], 2)).toEqual(['a', 'b']);
  });

  it('classifies cells', () => {
    expect(cellKind('on_time_rate', 0.9)).toBe('ratio');
    expect(cellKind('km', 12.5)).toBe('number');
    expect(cellKind('cost_per_delivery', 16722)).toBe('money');
    expect(cellKind('km', Number.NaN)).toBe('empty');
    expect(cellKind('x', null)).toBe('empty');
    expect(cellKind('x', '')).toBe('empty');
    expect(cellKind('x', true)).toBe('boolean');
    expect(cellKind('reason', 'refused')).toBe('text');
    expect(cellKind('x', { a: 1 })).toBe('json');
  });

  it('serialises JSON safely', () => {
    expect(prettyJson({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(prettyJson(undefined)).toBe('');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(prettyJson(cyclic)).toBe('');
    expect(compactJson({ a: 'x'.repeat(200) }, 20)).toHaveLength(20);
  });
});
