// Words that keep a video out of the automation: it gets no automatic title, categories or
// poster until a person decides. They are in the jav.blocked_word table, so they are changed
// there and not here (see the README). The codes in jav.approved_video skip them: a person has
// reviewed those videos. Each script reads both tables once, when it starts.
const db = require('../services/db');

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * RegExp of a word of the table. `*` is any letters, `?` one character or none, and a space or
 * a hyphen also matches the other one or nothing ("under-age": under age, underage).
 * English matches whole words; Japanese has no spaces, so it matches anywhere.
 */
function toRegExp(kind, word) {
  const body = [...word.trim()].map(char => {
    if (char === '*') return '[\\p{L}\\p{N}_]*';
    if (char === '?') return '.?';
    if (char === ' ' || char === '-') return '[- ]?';
    return escape(char);
  }).join('');
  return kind === 'title_en'
    ? new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, 'giu')
    : new RegExp(body, 'giu');
}

const codeKey = code => code.replace(/\s+/g, '').toUpperCase();

const spans = (regExp, text) => [...text.matchAll(regExp)]
  .filter(([match]) => match)
  .map(match => ({ start: match.index, end: match.index + match[0].length }));

/**
 * From the rows of the table, a function that returns the first blocked word of a video, or
 * null (always null for an approved code). An allowed word excuses the blocked ones inside it ("student" in "college student").
 */
function createBlocker(rows, approvedCodes = []) {
  const approved = new Set(approvedCodes.map(codeKey).filter(Boolean));
  const words = rows
    .filter(({ word }) => word.trim())
    .map(({ kind, word, allowed }) => ({ kind, word, allowed: Boolean(allowed), regExp: toRegExp(kind, word) }));

  const inTitle = (kind, title) => {
    const ofKind = words.filter(word => word.kind === kind);
    const excused = ofKind.filter(word => word.allowed).flatMap(word => spans(word.regExp, title));
    return ofKind.find(word => !word.allowed && spans(word.regExp, title)
      .some(({ start, end }) => !excused.some(span => span.start <= start && end <= span.end)));
  };

  return ({ code = '', titleEn = '', titleJa = '', categories = [] }) => {
    if (approved.has(codeKey(code))) return null;
    const found = words.find(word => word.kind === 'category' && !word.allowed && categories.includes(word.word.trim())) ||
      inTitle('title_en', titleEn) ||
      inTitle('title_ja', titleJa);
    return found ? found.word : null;
  };
}

let blocker;

/** The function of createBlocker for the words and approved codes in the database. */
function loadBlocker() {
  blocker ??= Promise.all([
    db.query('SELECT kind, word, allowed FROM jav.blocked_word WHERE only_preview = 0 ORDER BY id'),
    db.query('SELECT code FROM jav.approved_video')
  ]).then(([rows, approved]) => {
    // Without words everything would go through: something is wrong, better to stop.
    if (!rows.some(row => !row.allowed)) throw new Error('jav.blocked_word has no blocked words: apply database/schema.sql');
    return createBlocker(rows, approved.map(({ code }) => code));
  });
  return blocker;
}

let previewBlocker;

/** The same for the preview clips: every word of the table, and approved codes do not skip it. */
function loadPreviewBlocker() {
  previewBlocker ??= db.query('SELECT kind, word, allowed FROM jav.blocked_word ORDER BY id').then(rows => {
    if (!rows.some(row => !row.allowed)) throw new Error('jav.blocked_word has no blocked words: apply database/schema.sql');
    return createBlocker(rows);
  });
  return previewBlocker;
}

module.exports = { createBlocker, loadBlocker, loadPreviewBlocker };
