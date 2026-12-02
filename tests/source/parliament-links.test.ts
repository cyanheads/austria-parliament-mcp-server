/** @fileoverview Citation-only rendering of Parliament links in source HTML. */
import { expect, it } from 'vitest';
import { linksOf } from '@/services/parliament/common.js';
import { origin } from './fixtures.js';

it('keeps canonical question and answer references, withholding excluded files and statements', () => {
  const documents = '/dokument/BR';
  const records = '/gegenstand/BR';
  const delisted = `${records}/ABPR-BR/9`;
  const links = linksOf(
    `<ul>
      <li><a href="${records}/JPR-BR/7">Musterprojekt Glockenblume</a></li>
      <li><a href="${records}/ABPR-BR/8">8/ABPR-BR/99</a></li>
      <li><a href="${delisted}">9/ABPR-BR/99</a></li>
      <li><a href="${documents}/ABM-BR/7/fname_7.pdf">Musterprojekt Glockenblume</a></li>
      <li><a href="${records}/SNME/14">Musterprojekt Glockenblume</a></li>
      <li><a href="${documents}/BRSITZ/981/fname_10.html">Protokoll</a></li>
    </ul>`,
    { blocked: (url) => url === origin + delisted },
  );
  expect(links).toEqual([
    { label: '7/JPR-BR', url: `${origin + records}/JPR-BR/7` },
    { label: '8/ABPR-BR/99', url: `${origin + records}/ABPR-BR/8` },
    { label: 'Protokoll', url: `${origin + documents}/BRSITZ/981/fname_10.html` },
  ]);
});
