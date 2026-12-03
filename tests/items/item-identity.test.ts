/** @fileoverview Canonical item routes and observed report citation forms. */
import { expect, it } from 'vitest';
import {
  primaryCitation,
  resolveItem,
  safeCitation,
} from '@/services/parliament/items/item-identity.js';

it.each([
  [{ id: 'XXVIII/I/203' }, 'history'],
  [{ id: 'XXVIII/ME/28' }, 'reference'],
  [{ id: 'XXVIII/AB/2521' }, 'excluded'],
] as const)('keeps the existing path classification for %j', (selector, mode) => {
  expect(resolveItem(selector)).toMatchObject({ mode });
});

it.each([
  { id: 'BR/ME/28' },
  { id: 'BR/I/203' },
  { id: 'XXVIII/I-BR/203' },
  { id: 'XXVIII/SN/1' },
  { url: 'https://example.com/gegenstand/XXVIII/AS/28' },
  { id: 'XXVIII/AS/28?incorrect=true' },
  { citation: '28/AS', period: 'XXVIII' },
])('keeps the invalid selector outcome for %j', (selector) => {
  expect(() => resolveItem(selector)).toThrow(
    expect.objectContaining({ data: { reason: 'invalid_identifier' } }),
  );
});

it.each([
  ['XXVIII/AS/28', { url: '/gegenstand/XXVIII/AS/28/' }],
  ['XXVIII/GO/109', { id: 'XXVIII/GO/109' }],
] as const)('classifies the canonical unsupported path %s', (id, selector) => {
  expect(resolveItem(selector)).toMatchObject({ mode: 'unsupported', path: `/gegenstand/${id}` });
});

it.each([
  ['III-100 d.B.', 'III-100 d.B.', 'XXVIII', 'XXVIII/III/100'],
  ['III-109 und Zu III-109 d.B.', 'III-109 d.B.', 'XXVIII', 'XXVIII/III/109'],
  ['III-103 d.B. und Zu III-103 d.B. [1-3]', 'III-103 d.B.', 'XXI', 'XXI/III/103'],
  ['(Zu III-151 d.B.)-(Ersetzt III-151 d.B.)', 'III-151 d.B.', 'XXI', 'XXI/III/151'],
  ['III-928-BR/2026 d.B.', 'III-928-BR/2026 d.B.', undefined, 'BR/III-BR/928'],
  ['III-134-BR/94 d.B.', 'III-134-BR/94 d.B.', undefined, 'BR/III-BR/134'],
  ['III-259 und Zu III-259-BR/2004 d.B.', 'III-259-BR/2004 d.B.', undefined, 'BR/III-BR/259'],
] as const)('resolves published report citation %s', (citation, primary, period, id) => {
  expect(safeCitation(citation)).toBe(true);
  expect(primaryCitation(citation)).toBe(primary);
  expect(resolveItem({ citation, period })).toMatchObject({
    mode: 'history',
    citation: primary,
    path: `/gegenstand/${id}`,
  });
});

it.each([
  { citation: 'III-109 und Zu III-110 d.B.', period: 'XXVIII' },
  { citation: '(Zu III-151 d.B.)-(Ersetzt III-152 d.B.)', period: 'XXI' },
  { citation: 'III-928-BR/2026 d.B.', period: 'XXVIII' },
  { citation: 'III-928-BR/202 d.B.' },
  { citation: 'III-100 d.B.' },
])('rejects malformed or ambiguous report selector %j', (selector) => {
  expect(() => resolveItem(selector)).toThrow(
    expect.objectContaining({ data: { reason: 'invalid_identifier' } }),
  );
});
