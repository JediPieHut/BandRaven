import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const window = {};
runInNewContext(readFileSync(new URL('../br/tracklist-import.js', import.meta.url), 'utf8'), { window });
const { parse: rawParse, credits: rawCredits, key } = window.BRTracklist;
const parse = (...args) => structuredClone(rawParse(...args));
const credits = (...args) => structuredClone(rawCredits(...args));

test('reads numbered and timestamped DJ lists without splitting groups or punctuation', () => {
  const result = parse('01. [00:01:23] Mëra, Æ & Co. – Dawn - Reprise (Júno Remix) [Écho, Ltd.]\n02) 4:28 - 808 Club - Next');
  assert.deepEqual(result.rows.map(({ artist, title, label, remixer }) => [artist, title, label, remixer]), [
    ['Mëra, Æ & Co.', 'Dawn - Reprise (Júno Remix)', 'Écho, Ltd.', 'Júno'],
    ['808 Club', 'Next', '', ''],
  ]);
  assert.equal(result.rows[0].uncertain, true);
});

test('reads title-only setlists with an explicitly supplied performer and no inferred label', () => {
  const { rows } = parse('1. First song\n2. Last song\n3. ID - Unknown [TBA]', { performer: '秋、波' });
  assert.deepEqual(rows.map(({ artist, title, label }) => [artist, title, label]), [
    ['秋、波', 'First song', ''], ['秋、波', 'Last song', ''], ['', 'Unknown', ''],
  ]);
  assert.equal(parse('1. First song').rows[0].artist, '');
});

test('reads reordered CSV headings, escaped quotes, CRLF and quoted line breaks', () => {
  const { rows } = parse('\uFEFFTrack Title,Label,Artist,Remixer\r\n"Soft ""Echo"", Pt. 2","Récords, Inc.","Ária, Juni & Co.","Néon"\r\n"Two\r\nLines",,,"No one"\r\n', { format: 'csv', performer: 'Löw' });
  assert.deepEqual(rows.map(({ artist, title, label, remixer }) => [artist, title, label, remixer]), [
    ['Ária, Juni & Co.', 'Soft "Echo", Pt. 2', 'Récords, Inc.', 'Néon'], ['Löw', 'Two Lines', '', 'No one'],
  ]);
});

test('accepts explicit headerless CSV and reports invalid records without guessing column shifts', () => {
  assert.equal(parse('"Dúo, Group",First,Signal\nBad,Too,Many,CSV,Fields', { format: 'csv' }).issues.length, 1);
  assert.throws(() => parse('Artist,Title\n"Unclosed,Title', { format: 'csv' }), /CSV/);
  assert.throws(() => parse('name,length\nTest,3', { format: 'csv' }), /CSV/);
});

test('deduplicates within type using Unicode case and whitespace without conflating punctuation', () => {
  const { rows } = parse('Artist,Title,Label,Remixer\nÉcho,S1,Écho,Aria\nE\u0301CHO,S2,,Écho\n"Écho, Ltd.",S3,,');
  assert.deepEqual(credits(rows, { mode: 'both' }).map(x => [x.kind, x.name]), [
    ['artist', 'Écho'], ['label', 'Écho'], ['artist', 'Écho, Ltd.'],
  ]);
  assert.deepEqual(credits(rows, { mode: 'artists', remixers: true }).map(x => x.name), ['Écho', 'Aria', 'Écho, Ltd.']);
  assert.notEqual(key('Écho'), key('Echo'));
  assert.notEqual(key('A, B'), key('A B'));
});

test('leaves explicit unknown placeholders out and flags potentially ambiguous text credits', () => {
  const { rows } = parse('ID? - Opening [Unknown label]\nÁria feat. Jun - Last [White Label]\n03:30');
  assert.equal(rows[0].artist, '');
  assert.equal(rows[0].label, '');
  assert.equal(rows[1].artist, 'Ária feat. Jun');
  assert.equal(rows[1].uncertain, true);
  assert.equal(rows.length, 2);
});

test('skips post noise and transitions, keeping explicit guests and remixers separate', () => {
  const { rows } = parse('🔁 REPOST - DJ set\nTracklist:\nBig thanks - lovely crowd\n12 [04:30] 🔥 Álta, Inc. - First (feat. Örn) [Pétal] w/ Transition Artist - Fade [Other]\nw/ More Noise - Outro\n13. [ID 12] - Unknown\n14. Team & Co. - Last (Növa Remix) https://example.invalid/x');
  assert.deepEqual(rows.map(({ artist, label, remixer, guest }) => [artist, label, remixer, guest]), [
    ['Álta, Inc.', 'Pétal', '', 'Örn'], ['', '', '', ''], ['Team & Co.', '', 'Növa', ''],
  ]);
  assert.deepEqual(credits(rows, { mode: 'artists', remixers: true }).map(x => x.name), ['Álta, Inc.', 'Örn', 'Team & Co.', 'Növa']);
});
