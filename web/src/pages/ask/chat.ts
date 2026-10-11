// "Ask ops" conversation logic (pure, unit-tested in chat.test.ts): turns, request history,
// sessionStorage persistence, answer cleanup and the "data used" table detection.
import type { AskOpsMessage, AskOpsResponse, AskOpsToolCall } from '@/api/payloads';

/** Server schema (AskOpsIn): question 2..1000 characters, at most 20 history entries. */
export const QUESTION_MIN = 2;
export const QUESTION_MAX = 1000;
export const HISTORY_MAX_MESSAGES = 20;
/** The server truncates each history entry to 2000 characters before using it. */
export const HISTORY_MAX_CHARS = 2000;
/** Turns kept per depot in sessionStorage. */
export const STORED_TURNS_MAX = 50;

export type AnswerSource = AskOpsResponse['source'];

export interface ChatAnswer {
  text: string;
  source: AnswerSource;
  toolCalls: AskOpsToolCall[];
  /** ISO timestamp of the answer. */
  at: string;
}

/** One question and its answer (or error). */
export interface ChatTurn {
  id: string;
  question: string;
  askedAt: string;
  status: 'pending' | 'done' | 'error';
  answer: ChatAnswer | null;
  /** Server-localized (or client) error message for a failed request. */
  error: string | null;
  /** The page was left / reloaded while this question was in flight. */
  interrupted?: boolean;
}

export type QuestionProblem = 'short' | 'long';

export function validateQuestion(text: string): QuestionProblem | null {
  const n = text.trim().length;
  if (n < QUESTION_MIN) return 'short';
  if (n > QUESTION_MAX) return 'long';
  return null;
}

const clip = (s: string) => (s.length > HISTORY_MAX_CHARS ? s.slice(0, HISTORY_MAX_CHARS) : s);

/** Previous answered turns as request history (user + assistant pairs, newest last). Failed turns are skipped. */
export function buildHistory(turns: readonly ChatTurn[]): AskOpsMessage[] {
  const out: AskOpsMessage[] = [];
  for (const turn of turns) {
    if (turn.status !== 'done' || !turn.answer) continue;
    out.push({ role: 'user', content: clip(turn.question) }, { role: 'assistant', content: clip(turn.answer.text) });
  }
  return out.slice(-HISTORY_MAX_MESSAGES);
}

export function storageKey(depotId: string): string {
  return `lg.askops.${depotId}`;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Object.prototype.toString.call(v) === '[object Object]';
}

function toToolCall(v: unknown): AskOpsToolCall | null {
  if (!isPlainObject(v) || typeof v.name !== 'string') return null;
  return { name: v.name, args: v.args ?? null, result: v.result ?? null };
}

/** Normalises a server response or a stored answer; null when it is not usable. */
export function toAnswer(v: unknown, at: string): ChatAnswer | null {
  if (!isPlainObject(v) || typeof v.text !== 'string') return null;
  const source: AnswerSource = v.source === 'gemini' ? 'gemini' : 'fallback';
  const calls = Array.isArray(v.toolCalls) ? v.toolCalls.map(toToolCall).filter((c): c is AskOpsToolCall => c !== null) : [];
  return { text: v.text, source, toolCalls: calls, at: typeof v.at === 'string' ? v.at : at };
}

export function answerFromResponse(res: AskOpsResponse, at: string): ChatAnswer {
  return (
    toAnswer({ text: typeof res.answer === 'string' ? res.answer : '', source: res.source, toolCalls: res.tool_calls, at }, at) ?? {
      text: '',
      source: 'fallback',
      toolCalls: [],
      at,
    }
  );
}

function toTurn(v: unknown): ChatTurn | null {
  if (!isPlainObject(v)) return null;
  const { id, question, askedAt, status } = v;
  if (typeof id !== 'string' || typeof question !== 'string' || typeof askedAt !== 'string') return null;
  if (status === 'done') {
    const answer = toAnswer(v.answer, askedAt);
    return answer ? { id, question, askedAt, status: 'done', answer, error: null } : null;
  }
  if (status === 'error' || status === 'pending') {
    // A question still pending in storage was interrupted by a reload: offer a retry.
    const interrupted = status === 'pending' || v.interrupted === true;
    return { id, question, askedAt, status: 'error', answer: null, error: typeof v.error === 'string' ? v.error : null, interrupted };
  }
  return null;
}

/** Parses stored turns defensively (sessionStorage content is untrusted). */
export function parseStoredTurns(raw: string | null | undefined): ChatTurn[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data
    .map(toTurn)
    .filter((t): t is ChatTurn => t !== null)
    .slice(-STORED_TURNS_MAX);
}

export function serializeTurns(turns: readonly ChatTurn[]): string {
  return JSON.stringify(turns.slice(-STORED_TURNS_MAX));
}

/**
 * Answers are rendered as plain text (never HTML). Gemini sometimes adds Markdown: drop emphasis and
 * heading markers and turn list markers into bullets so the text reads cleanly.
 */
export function plainAnswer(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[ \t]*[*-][ \t]+/gm, '• ')
    .trim();
}

/** Array of plain objects → rendered as a table in "data used". */
export function isRecordArray(v: unknown): v is Record<string, unknown>[] {
  return Array.isArray(v) && v.length > 0 && v.every(isPlainObject);
}

/** Union of the keys of all rows, in first-seen order (capped so a table stays readable). */
export function tableColumns(rows: readonly Record<string, unknown>[], max = 12): string[] {
  const keys: string[] = [];
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (!keys.includes(k)) keys.push(k);
      if (keys.length >= max) return keys;
    }
  }
  return keys;
}

/** Ratios (0..1) the analytics tools return; shown as percentages. */
const RATIO_KEYS = new Set(['on_time_rate', 'route_efficiency', 'efficiency', 'utilization', 'driver_utilization']);
/** Integer IDR amounts. */
const MONEY_KEYS = new Set(['cost', 'total_cost', 'cost_per_delivery']);

export type CellKind = 'empty' | 'ratio' | 'money' | 'number' | 'boolean' | 'text' | 'json';

export function cellKind(key: string, value: unknown): CellKind {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'empty';
    if (RATIO_KEYS.has(key)) return 'ratio';
    return MONEY_KEYS.has(key) ? 'money' : 'number';
  }
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'text';
  return 'json';
}

/** Pretty JSON for tool arguments / non-tabular results ('' when the value cannot be serialised). */
export function prettyJson(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2) ?? '';
  } catch {
    return '';
  }
}

/** Compact one-line JSON for nested values inside a table cell. */
export function compactJson(v: unknown, max = 120): string {
  let s: string;
  try {
    s = JSON.stringify(v) ?? '';
  } catch {
    s = '';
  }
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function newTurnId(): string {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
