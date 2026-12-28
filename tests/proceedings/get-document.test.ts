/** @fileoverview Licensed Markdown conversion, section navigation, and typed document outcomes. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectStrictLimitRejection } from '../helpers/page-limit.js';
import { contentText, origin, robots, stubParliament } from '../source/fixtures.js';

let getDocument: typeof import('@/mcp-server/tools/definitions/get-document.tool.js').getDocument;
beforeEach(async () => {
  vi.resetModules();
  ({ getDocument } = await import('@/mcp-server/tools/definitions/get-document.tool.js'));
});
afterEach(() => vi.unstubAllGlobals());

const protocol = '/dokument/XXVIII/NRSITZ/61/fnameorig_510.html';
const document = '/dokument/XXVIII/I/27/fnameorig_702.html';

function html(body: string) {
  return new Response(`<!doctype html><html><body>${body}</body></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

it.each(['A_-_09_00_00_004.html', 'B_-_09_06_42_00805204.html', 'C_-_09_06_45_00808548.html'])(
  'reads the sitting speech file %s only for a plenary sitting',
  async (filename) => {
    const url = `/dokument/XXVIII/NRSITZ/32/${filename}`;
    const request = stubParliament((target) => {
      if (target.pathname === '/robots.txt') return robots();
      expect(target.pathname).toBe(url);
      return html('<p>Rede.</p>');
    });
    const forbidden = await runToolContract(getDocument, { url: url.replace('/NRSITZ/', '/I/') });
    expect(forbidden.structuredContent).toMatchObject({
      error: { data: { reason: 'not_licensed' } },
    });
    expect(request).not.toHaveBeenCalled();
    const result = await runToolContract(getDocument, { url });
    expect(result.structuredContent).toMatchObject({ url: origin + url, markdown: 'Rede.' });
    expect(contentText(result)).toContain('Rede.');
  },
);

it('preserves a whole speech and its line breaks while removing restricted or active markup', async () => {
  const allowed = '/person/501';
  const blocked = '/person/502';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(blocked);
    expect(url.pathname + url.search + url.hash).toBe(protocol);
    return html(`
      <header>HeaderLeak</header>
      <nav>NavLeak</nav>
      <p id="130" class="randnummer" title="Eva Meier">RN/130</p>
      <p><strong><a href="${allowed}">Eva Meier</a></strong>: Erster Satz.<br>Zweiter Satz.</p>
      <p><em>(Beifall.)</em> <a href="${blocked}">Name weiterhin sichtbar</a></p>
      <p><a href="javascript:void(0)">Ohne aktiven Link</a></p>
      <p><a href="/dokument/XXVIII/J/2/fname_303.html">ExcludedSubject</a> ExcludedCopy</p>
      <p><a href="/dokument/XXVIII/ABM/8/fname_304.html">Musterprojekt Glockenblume</a></p>
      <p>Die Beantwortung erfolgt im Ausschuss.</p>
      <p class="attached-question">QuestionAttachment</p>
      <div aria-hidden="true">HiddenLeak</div>
      <script>ScriptLeak</script>
      <p>Präsidium: Ende der Rede.</p>
    `);
  });
  const result = await runToolContract(getDocument, { url: protocol });
  const markdown = [
    '### RN/130 Eva Meier',
    `**[Eva Meier](<${origin}${allowed}>)**: Erster Satz.  \nZweiter Satz.`,
    '*(Beifall.)* Name weiterhin sichtbar',
    'Ohne aktiven Link',
    'Die Beantwortung erfolgt im Ausschuss.',
    'Präsidium: Ende der Rede.',
  ].join('\n\n');
  expect(result.structuredContent).toMatchObject({
    found: true,
    url: origin + protocol,
    markdown,
    size_bytes: Buffer.byteLength(markdown),
    source: { url: origin + protocol, credit: expect.stringContaining('converted to Markdown') },
  });
  expect(contentText(result)).toContain(markdown);
  expect(contentText(result)).toContain('converted to Markdown');
  expect(contentText(result)).not.toMatch(
    /HeaderLeak|NavLeak|HiddenLeak|ScriptLeak|Excluded|QuestionAttachment|javascript:/,
  );
});

it('preserves comparison columns, nested data, spans and line breaks', async () => {
  const blocked = '/person/502';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(blocked);
    return html(`<table><thead><tr><td>Geltend</td><td>Vorgeschlagen</td></tr></thead><tbody>
      <tr><td colspan="2">Artikel 1</td></tr>
      <tr><td></td><td>A | B<br><a href="/person/501?q=A|B">Link | Name<br>weiter</a><br><a href="${blocked}">Blocked</a></td></tr>
      <tr><td><table><tr><td><table><tr><td>§ 1</td><td>Geltung</td></tr></table></td></tr>
        <tr><td>Weiter</td></tr></table></td><td>Neu</td></tr>
      </tbody></table>`);
  });
  const result = await runToolContract(getDocument, { url: document });
  const markdown = [
    '| Geltend | Vorgeschlagen |',
    '| --- | --- |',
    '| Artikel 1 |  |',
    `|  | A \\| B<br>[Link \\| Name<br>weiter](<${origin}/person/501?q=A\\|B>)<br>Blocked |`,
    '| ⟨⟨§ 1 · Geltung⟩⟩<br>⟨Weiter⟩ | Neu |',
  ].join('\n');
  expect(result.structuredContent).toMatchObject({ markdown });
  expect(contentText(result)).toContain(markdown);
  expect(contentText(result)).not.toContain(blocked);
});

it('keeps oversized headerless table rows and their positions together in one section', async () => {
  const large = 'ä'.repeat(20001);
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : html(`<h1>Stenographisches<br><em>Protokoll</em></h1><table>
        <tr><td rowspan="2">Erster Wert</td><td>${large}</td></tr>
        <tr><td colspan="999999999">Zweiter Wert</td></tr>
      </table><p id="130" class="randnummer">RN/130</p><p>Schluss.</p>`),
  );
  const overview = await runToolContract(getDocument, { url: protocol });
  expect(overview.structuredContent).toMatchObject({
    outline: [
      { id: 'section-1', label: 'Stenographisches Protokoll' },
      { id: 'section-2', label: 'Section 2' },
      { id: 'rn-130', label: 'RN/130' },
    ],
  });
  expect(contentText(overview)).toContain('Stenographisches Protokoll');
  const heading = await runToolContract(getDocument, { url: protocol, section: 'section-1' });
  expect(heading.structuredContent).toMatchObject({
    markdown: '# Stenographisches *Protokoll*',
    next_section: 'section-2',
  });
  const section = await runToolContract(getDocument, { url: protocol, section: 'section-2' });
  const markdown = `- Column 1 (rows 1–2): Erster Wert · Column 2: ${large}\n- Columns 2–1001: Zweiter Wert`;
  expect(section.structuredContent).toMatchObject({ markdown, next_section: 'rn-130' });
  expect(contentText(section)).toContain(markdown);
});

it('filters before paging with stable section IDs and unfiltered next_section', async () => {
  const body = Array.from(
    { length: 511 },
    (_, i) =>
      `<p class="randnummer" id="${i + 1}" title="${i % 2 ? 'Rede: Müller' : 'Bericht'}"></p><p>${'Text '.repeat(20)}</p>`,
  ).join('');
  stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : html(body)));
  const first = await runToolContract(getDocument, { url: protocol });
  expect(first.structuredContent).toMatchObject({
    outline_count: 511,
    outline_next_page: 2,
    has_more: true,
  });
  expect(first.structuredContent).toHaveProperty('outline.length', 100);
  expect(contentText(first)).toContain('outline_page');
  expect(contentText(first)).toContain('outline_limit');
  const args = { url: protocol, outline_contains: ': MULLER', outline_limit: 1 };
  const second = await runToolContract(getDocument, { ...args, outline_page: 2 });
  expect(second.structuredContent).toMatchObject({
    outline_count: 255,
    outline_next_page: 3,
    outline: [{ id: 'rn-4', rn: '4', label: 'RN/4 Rede: Müller' }],
  });
  expect(contentText(second)).toContain('outline_count: 255');
  expect(contentText(second)).toContain('rn-4');
  const selected = await runToolContract(getDocument, { url: protocol, section: 'rn-4' });
  expect(selected.structuredContent).toMatchObject({
    section: { id: 'rn-4' },
    next_section: 'rn-5',
  });
  const last = await runToolContract(getDocument, { ...args, outline_page: 255 });
  expect(last.structuredContent).toMatchObject({
    outline: [{ id: 'rn-510' }],
    outline_next_page: null,
  });
  const past = await runToolContract(getDocument, { ...args, outline_page: 256 });
  expect(past.structuredContent).toMatchObject({
    outline: [],
    outline_count: 255,
    outline_next_page: null,
  });
  expect(contentText(past)).toContain('beyond the end');
  const none = await runToolContract(getDocument, { url: protocol, outline_contains: 'Missing' });
  expect(none.structuredContent).toMatchObject({
    outline: [],
    outline_count: 0,
    outline_next_page: null,
    has_more: false,
  });
  expect(contentText(none)).toContain('No outline');
  const clamped = await runToolContract(getDocument, { url: protocol, outline_limit: 101 });
  expect(clamped.structuredContent).toHaveProperty('outline.length', 100);
  expect(contentText(clamped)).toContain('clamped to 100');
  expect(contentText(clamped)).toContain('outline_page');
  await expectStrictLimitRejection(
    async () => (await import('@/mcp-server/tools/definitions/get-document.tool.js')).getDocument,
    { url: protocol, outline_limit: 101 },
    100,
  );
});

it('ignores outline inputs on short text but rejects them alongside selectors pre-network', async () => {
  const request = stubParliament((url) =>
    url.pathname === '/robots.txt' ? robots() : html('<p>Kurz</p>'),
  );
  for (const selector of [
    { section: 'rn-1' },
    ...['#1', '/RN/1', '#RU_1', '#R_1_2', '#TEXTOBJ_2', '#Seite_03.html', '#TOP_4'].map(
      (anchor) => ({ url: protocol + anchor }),
    ),
  ]) {
    for (const option of [
      { outline_page: 1 },
      { outline_limit: 100 },
      { outline_contains: 'Rede' },
    ]) {
      const r = await runToolContract(getDocument, { url: protocol, ...selector, ...option });
      expect(r.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_identifier' } },
      });
      expect(contentText(r)).toContain('selector');
    }
  }
  expect(request).not.toHaveBeenCalled();
  const r = await runToolContract(getDocument, { url: protocol, outline_contains: 'Rede' });
  expect(r.structuredContent).toMatchObject({ markdown: 'Kurz' });
  expect(contentText(r)).toContain('ignored');
});

it.each([
  'Dringliche Anfrage',
  'Dringliche Anfragen',
  '<a href="/gegenstand/XXVII/J/11286">Hidden subject</a>',
])('keeps navigation past a withheld heading (%s)', async (label) => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : html(
          `<p>Vorher</p><p class="ZM"><a name="TOP_270266"><span style="display:none">15.00.51</span></a>${label}</p><p>Hidden subject (11286/J)</p><p>Debatte beginnt.</p>`,
        ),
  );
  const r = await runToolContract(getDocument, { url: `${protocol}#TOP_270266` });
  expect(r.structuredContent).toMatchObject({
    markdown: 'Debatte beginnt.',
    section: { id: 'top-270266' },
  });
  expect(contentText(r)).not.toContain('Hidden subject');
});

it.each([
  'Die Dringliche Anfrage hat folgenden Wortlaut:',
  'Die schriftlich eingebrachte Anfrage, <a href="/PAKT/VHG/XXVII/M/M_00179/index.shtml">179/M</a>, hat folgenden Wortlaut:',
  'Die schriftlich eingebrachte Anfrage,174/M, hat folgenden Wortlaut:',
  'Die schriftliche Anfrage hat folgenden Wortlaut:',
  'Die Anfragebeantwortung hat folgenden Wortlaut:',
])('withholds the whole quoted document across protocol pages (%s)', async (marker) => {
  const body = `<div><p>Vorher</p><p class="ZM"><a name="TOP_42"></a>Dringliche Anfrage</p>
    <p>Zur Verlesung.</p><p><i>${marker}</i></p><p><i>PrivateBodyStart</i></p></div>
    <div><a name="Seite_0159.html"></a><hr><p><i>PrivateBodyMiddle</i></p>
    <table><tr><td>PrivateTable</td></tr></table><ol><li>PrivateList</li></ol>
    <p><i>PrivateBodyEnd</i></p><p class="ZM">*****</p>
    <p>Präsident: Zur Geschäftsordnung.</p><p class="RB"><a name="RU_7">15.01</a></p><p><a name="R_7_1">Abgeordnete Muster:</a> Rede danach.</p></div>`;
  stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : html(body)));
  for (const input of [
    { url: protocol },
    { url: `${protocol}#TOP_42` },
    { url: protocol, section: 'top-42' },
    { url: `${protocol}#Seite_0159.html` },
    { url: protocol, section: 'section-1' },
  ]) {
    const result = await runToolContract(getDocument, input);
    expect(result.structuredContent).toMatchObject({
      found: true,
      markdown: expect.stringContaining('Zur Geschäftsordnung.'),
    });
    expect(contentText(result)).toContain('Zur Geschäftsordnung.');
    expect(JSON.stringify(result)).not.toMatch(/Private|179\/M|folgenden Wortlaut/);
  }
  const next = await runToolContract(getDocument, { url: `${protocol}#RU_7` });
  expect(contentText(next)).toContain('Rede danach.');
});

it('stops a quotation at an unnumbered chair turn or a new speech and preserves unrelated wording', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : html(`
    <p><i>Die schriftlich eingebrachte Anfrage hat folgenden Wortlaut:</i></p>
    <p><i>PrivateBody</i></p><p><strong>Präsident Dr. </strong>Vorsitz: Weiter.</p>
    <p>Der Wortlaut der Anfrage ist unter folgendem Link abrufbar:</p><p>Vortrag.</p>
    <p>Der Antrag hat folgenden Gesamtwortlaut:</p><p>Beschluss.</p>
    <p>Die Dringliche Anfrage hat folgenden Wortlaut:</p><p>PrivateTail</p>
    <p class="randnummer" id="101" title="Rednerin"></p><p>Zusatzfrage.</p>`),
  );
  const result = await runToolContract(getDocument, { url: protocol });
  for (const expected of ['Weiter.', 'Vortrag.', 'Beschluss.', 'Zusatzfrage.'])
    expect(contentText(result)).toContain(expected);
  expect(JSON.stringify(result)).not.toContain('Private');
});

it('reads agenda TOP anchors without adding a section boundary', async () => {
  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : html(
          '<p>Vorher</p><a name="TOP_327316"></a><p>Debatte beginnt.</p><p class="randnummer" id="5">RN/5</p>',
        ),
  );
  for (const input of [
    { url: `${protocol}#TOP_327316` },
    { url: protocol, section: 'top-327316' },
  ]) {
    const r = await runToolContract(getDocument, input);
    expect(r.structuredContent).toMatchObject({
      section: { id: 'top-327316', url: `${origin}${protocol}#TOP_327316` },
      markdown: 'Debatte beginnt.',
      next_section: 'rn-5',
    });
    expect(contentText(r)).not.toContain('Vorher');
  }
});

it('returns a multi-RN outline and resolves later sections by ID, path suffix, or fragment', async () => {
  const middle = 'Ein zweiter Abschnitt.';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search + url.hash).toBe(protocol);
    return html(`
      <p class="randnummer" id="9" title="Beginn">RN/9</p><p>${'ä'.repeat(19990)}</p>
      <p class="randnummer" id="42.2" title="Fortsetzung">RN/42.2</p><p>${middle}</p>
      <p class="randnummer" id="130" title="Schluss">RN/130</p><p>Letzter Abschnitt.</p>`);
  });
  const overview = await runToolContract(getDocument, { url: protocol });
  const markdown = `### RN/42.2 Fortsetzung\n\n${middle}`;
  expect(overview.structuredContent).toMatchObject({
    source: { credit: 'Parlament Österreich, parliamentary free work' },
    outline: [
      { id: 'rn-9', label: 'RN/9 Beginn', rn: '9', url: `${origin + protocol}#9` },
      {
        id: 'rn-42.2',
        label: 'RN/42.2 Fortsetzung',
        rn: '42.2',
        url: `${origin + protocol}#42.2`,
        size_bytes: Buffer.byteLength(markdown),
      },
      { id: 'rn-130', label: 'RN/130 Schluss', rn: '130', url: `${origin + protocol}#130` },
    ],
  });
  expect(contentText(overview)).toContain('Use a section ID from the outline');
  expect(contentText(overview)).not.toContain('converted to Markdown');
  expect(contentText(overview)).toContain(`](<${origin}${protocol}#42.2>)`);
  for (const input of [
    { url: protocol, section: 'rn-42.2' },
    { url: `${protocol}/RN/42.2` },
    { url: `${origin}${protocol}#RN/42.2`, section: 'rn-42.2' },
  ]) {
    const selected = await runToolContract(getDocument, input);
    expect(selected.structuredContent).toMatchObject({
      section: { id: 'rn-42.2', rn: '42.2' },
      markdown,
      next_section: 'rn-130',
      source: { credit: 'Parlament Österreich, parliamentary free work (converted to Markdown)' },
    });
    expect(contentText(selected)).toContain(markdown);
    expect(contentText(selected)).toContain('converted to Markdown');
    expect(contentText(selected)).toContain('rn-130');
  }
  const last = await runToolContract(getDocument, { url: `${protocol}#130` });
  expect(last.structuredContent).toMatchObject({
    section: { id: 'rn-130' },
    next_section: null,
  });
  expect(contentText(last)).toContain('Letzter Abschnitt.');
  const missing = await runToolContract(getDocument, { url: `${protocol}#999` });
  expect(missing.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'unknown_section' },
    },
  });
  expect(contentText(missing)).toContain('use an ID from the outline');
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  { suffix: '🌿 Ende.', last: '🌿 Ende.' },
  { suffix: '# 🌿 Ende.', last: '\\# 🌿 Ende.' },
])('keeps the full UTF-8 body navigable with plain suffix $suffix', async ({ suffix, last }) => {
  const first = 'ü'.repeat(20000);
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname).toBe(document);
    return html(`<p>${first}${suffix}</p>`);
  });
  const outline = await runToolContract(getDocument, { url: document });
  expect(outline.structuredContent).toMatchObject({
    size_bytes: 40000 + Buffer.byteLength(suffix),
    outline: [
      { id: 'section-1', label: 'Section 1', rn: null, size_bytes: 40000, url: origin + document },
      {
        id: 'section-2',
        label: 'Section 2',
        rn: null,
        size_bytes: Buffer.byteLength(last),
        url: origin + document,
      },
    ],
  });
  expect(contentText(outline)).toContain('Section 2');
  const [start, end] = await Promise.all([
    runToolContract(getDocument, { url: document, section: 'section-1' }),
    runToolContract(getDocument, { url: document, section: 'section-2' }),
  ]);
  expect(start.structuredContent).toMatchObject({ markdown: first, next_section: 'section-2' });
  expect(end.structuredContent).toMatchObject({ markdown: last, next_section: null });
  expect(contentText(start)).toContain(first);
  expect(contentText(end)).toContain(last);
});

it('keeps an oversized RN heading, emphasized link, and code fence intact in selected sections', async () => {
  const long = 'ü'.repeat(20020);
  const person = `${origin}/person/501`;
  const expected = [
    { id: 'rn-130', rn: '130', markdown: `### RN/130 ${long}` },
    { id: 'section-2', rn: null, markdown: `**[${long}](<${person}>)**` },
    { id: 'section-3', rn: null, markdown: `\`\`\`\n${long}\n\`\`\`` },
    { id: 'rn-131', rn: '131', markdown: '### RN/131 Schluss\n\nLetzter Abschnitt.' },
  ];
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search + url.hash).toBe(protocol);
    return html(
      `<p class="randnummer" id="130" title="${long}">RN/130</p><p><strong><a href="${person}">${long}</a></strong></p><pre>${long}</pre><p class="randnummer" id="131" title="Schluss">RN/131</p><p>Letzter Abschnitt.</p>`,
    );
  });
  const overview = await runToolContract(getDocument, { url: protocol });
  const entries = expected.map(({ id, rn, markdown }) => ({
    id,
    rn,
    size_bytes: Buffer.byteLength(markdown),
    url: origin + protocol + (rn ? `#${rn}` : ''),
  }));
  expect(overview.structuredContent).toMatchObject({ outline: entries });
  for (const [index, { id, rn, markdown }] of expected.entries()) {
    const selected = await runToolContract(
      getDocument,
      rn ? { url: `${protocol}#${rn}` } : { url: protocol, section: id },
    );
    expect(selected.structuredContent).toMatchObject({
      markdown,
      section: entries[index],
      next_section: expected[index + 1]?.id ?? null,
    });
    expect(contentText(selected)).toContain(markdown);
    expect(contentText(selected)).toContain(id);
    expect(contentText(overview)).toContain(id);
  }
});

it('reads initiative HTML and returns a reference for PDF-only initiatives', async () => {
  const pdf = '/dokument/XXVIII/BI/13/imfname_1657953.pdf';
  const page = '/dokument/XXVIII/BI/2/fnameorig_1658674.html';
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === pdf)
      return new Response(null, { headers: { 'Content-Type': 'application/pdf' } });
    expect(url.pathname).toBe(page);
    return html('<p>Bürgerinitiative</p>');
  });
  const result = await runToolContract(getDocument, { url: page });
  expect(result.structuredContent).toMatchObject({ markdown: 'Bürgerinitiative' });
  expect(contentText(result)).toContain('Bürgerinitiative');
  const reference = await runToolContract(getDocument, { url: pdf });
  expect(reference.structuredContent).toMatchObject({
    found: true,
    reason: 'format_unavailable',
    url: origin + pdf,
  });
  expect(contentText(reference)).toContain('format_unavailable');
});

it('reports direct PDF, delisted, missing, incompatible, and forbidden documents distinctly', async () => {
  const pdf = '/dokument/XXVIII/NRSITZ/44/TO_16447534.pdf';
  const historicalPdf = '/dokument/BR1RP/BRSITZ/91/imfname_274812.pdf';
  const missingPdf = '/dokument/XXVIII/NRSITZ/44/TO_99999999.pdf';
  const delisted = document.replace('702', '703');
  const incompatible = document.replace('702', '704');
  const negotiatedPdf = document.replace('702', '705');
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(delisted);
    if (url.pathname === document || url.pathname === missingPdf)
      return new Response(null, { status: 404 });
    if (url.pathname === pdf || url.pathname === historicalPdf || url.pathname === negotiatedPdf)
      return new Response(null, {
        headers: { 'Content-Type': 'application/pdf' },
      });
    expect(url.pathname).toBe(incompatible);
    return html('<nav>Nothing eligible</nav>');
  });
  const unsupported = await runToolContract(getDocument, {
    url: '/dokument/XXVIII/SN/7/fname_702.html',
  });
  expect(unsupported.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.Forbidden,
      data: { reason: 'not_licensed' },
    },
  });
  expect(contentText(unsupported)).toContain('choose an eligible parliamentary document');
  expect(contentText(unsupported)).toContain(
    'Written questions, answers, and statements are excluded.',
  );
  const historicalItem = await runToolContract(getDocument, {
    url: historicalPdf.replace('/BRSITZ/', '/AUB-BR/'),
  });
  expect(historicalItem.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.Forbidden, data: { reason: 'not_licensed' } },
  });
  const conflict = await runToolContract(getDocument, { url: `${protocol}#9`, section: 'rn-130' });
  expect(conflict.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_identifier' },
    },
  });
  expect(contentText(conflict)).toContain('at most one selector');
  expect(request).not.toHaveBeenCalled();
  for (const [url, found, reason] of [
    [missingPdf, false, 'not_found'],
    [pdf, true, 'format_unavailable'],
    [historicalPdf, true, 'format_unavailable'],
    [delisted, false, 'delisted'],
    [document, false, 'not_found'],
    [negotiatedPdf, true, 'format_unavailable'],
  ] as const) {
    const result = await runToolContract(getDocument, { url });
    expect(result.structuredContent).toMatchObject({
      found,
      reason,
      url: origin + url,
      source: { url: origin + url, credit: 'Parlament Österreich, parliamentary free work' },
    });
    expect(contentText(result)).toContain(reason);
    expect(contentText(result)).toContain(`](<${origin}${url}>)`);
    expect(contentText(result)).not.toContain('converted to Markdown');
    expect(result.structuredContent).not.toHaveProperty('markdown');
  }
  const bad = await runToolContract(getDocument, { url: incompatible });
  expect(bad.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(bad)).toContain('retain the request ID');
  expect(request).toHaveBeenCalledTimes(7);
});

it.each([
  '/dokument/XXVIII/A-VF/1/00938/TO_16964577.html',
  '/dokument/XXVIII/A-VF/1/00938/TO_16964577.pdf',
  '/dokument/BR/A-JU-BR/1/00114/TO_17040530.html',
  '/dokument/BR/A-JU-BR/1/00114/TO_17040530.pdf',
])('rejects the official committee agenda %s as ineligible before fetching', async (path) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url: origin + path });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.Forbidden, data: { reason: 'not_licensed' } },
  });
  expect(contentText(result)).toContain('Open the committee agenda on Parliament’s website.');
  expect(contentText(result)).toContain('choose an eligible parliamentary document');
  expect(request).not.toHaveBeenCalled();
});

it.each([
  '/dokument/XXVIII/A-VF/1/00938/fname_16964577.html',
  '/dokument/XXVIII/A-VF/1/00938/TO_16964577.html#9',
  '/dokument/XXVIII/A-JU-BR/1/00114/TO_17040530.html',
  '/dokument/BR/A-VF/1/00938/TO_16964577.pdf',
])('rejects malformed committee agenda paths or selectors %s', async (url) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
  });
  expect(contentText(result)).toContain('at most one selector');
  expect(request).not.toHaveBeenCalled();
});

it.each([
  '/dokument/XXVIII/III/100/imfname_1667829.pdf',
  '/dokument/BR/III-BR/928/imfname_1768566.pdf',
])('keeps report attachments outside the document allowlist %s', async (url) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.Forbidden, data: { reason: 'not_licensed' } },
  });
  expect(contentText(result)).toContain('choose an eligible parliamentary document');
  expect(request).not.toHaveBeenCalled();
});

it('passes caller cancellation through the in-flight document fetch', async () => {
  const caller = new AbortController();
  const cancelled = new DOMException('Stopped by the document reader', 'AbortError');
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/robots.txt') return robots();
    expect(url.href).toBe(origin + document);
    expect(init?.signal?.aborted).toBe(false);
    caller.abort(cancelled);
    expect(init?.signal?.aborted).toBe(true);
    throw init?.signal?.reason;
  });
  vi.stubGlobal('fetch', request);
  const result = await runToolContract(
    getDocument,
    { url: document },
    {
      context: { signal: caller.signal },
    },
  );
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled, message: cancelled.message },
  });
  expect(contentText(result)).toContain(cancelled.message);
  expect(request).toHaveBeenCalledTimes(2);
});

it('reports a delisted redirect as a withdrawn document on both response surfaces', async () => {
  const withdrawn = document.replace('702', '706');
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(withdrawn);
    expect(url.pathname).toBe(document);
    return new Response(null, { status: 302, headers: { location: withdrawn } });
  });
  const result = await runToolContract(getDocument, { url: document });
  expect(result.structuredContent).toMatchObject({
    url: origin + document,
    found: false,
    reason: 'delisted',
  });
  expect(contentText(result)).toContain('delisted');
  expect(contentText(result)).toContain(origin + document);
  expect(contentText(result)).not.toContain(withdrawn);
  expect(request).toHaveBeenCalledTimes(2);
});

it('reports the ingress limit on both response surfaces', async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(65);
  let delivered = 0;
  const cancel = vi.fn();
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    const body = new ReadableStream(
      {
        pull(controller) {
          if (delivered++ < 65) controller.enqueue(chunk);
          else controller.close();
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  });
  const result = await runToolContract(getDocument, { url: document });
  const message = 'Parliament returned a response larger than 64 MiB.';
  expect(result.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      message,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(result)).toContain(message);
  expect(contentText(result)).toContain('retain the request ID');
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  [200, 'application/pdf', 'format_unavailable'],
  [404, 'application/pdf', 'not_found'],
  [200, 'application/octet-stream', 'upstream_contract'],
] as const)('cancels an unread HTTP %s %s body', async (status, mime, reason) => {
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    controller.enqueue(Uint8Array.of(65));
    controller.close();
  });
  const cancel = vi.fn();
  stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    return new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), {
      status,
      headers: { 'content-type': mime },
    });
  });
  const result = await runToolContract(getDocument, { url: document });
  if (reason === 'upstream_contract') {
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError, data: { reason } },
    });
    expect(contentText(result)).toContain('unexpected document format');
  } else {
    expect(result.structuredContent).toMatchObject({ found: status === 200, reason });
    expect(contentText(result)).toContain(reason);
  }
  expect(pull).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});

it('keeps non-anchored heading splits and strict isLicensedDocumentPath casing unchanged', async () => {
  const { isLicensedDocumentPath } = await import(
    '@/services/parliament/proceedings/document-path.js'
  );
  expect(isLicensedDocumentPath('/dokument/XXVIII/NRSITZ/32/fnameorig_1740953.html')).toBe(true);
  expect(isLicensedDocumentPath('/dokument/xxviii/nrsitz/32/fnameorig_1740953.html')).toBe(false);
  expect(isLicensedDocumentPath('/DOKUMENT/XXVIII/NRSITZ/32/fnameorig_1740953.html')).toBe(false);

  stubParliament((url) =>
    url.pathname === '/robots.txt'
      ? robots()
      : html(
          `<h1><em>Erster<br>Teil</em></h1><p>${'ä'.repeat(19990)}</p><h2><a href="/person/501">Zweiter<br>Teil</a></h2><p>Inhalt.</p>`,
        ),
  );
  const overview = await runToolContract(getDocument, { url: document });
  expect(overview.structuredContent).toMatchObject({
    outline: [
      { id: 'section-1', label: 'Erster Teil', rn: null },
      { id: 'section-2', label: 'Zweiter Teil', rn: null },
    ],
  });
  const part1 = await runToolContract(getDocument, { url: document, section: 'section-1' });
  expect(part1.structuredContent).toMatchObject({
    markdown: expect.stringMatching(/^# \*Erster Teil\*\n\n/),
  });
  const part2 = await runToolContract(getDocument, { url: document, section: 'section-2' });
  expect(part2.structuredContent).toMatchObject({
    markdown: `## [Zweiter Teil](<${origin}/person/501>)\n\nInhalt.`,
  });
});

it('canonicalizes lowercase document paths before license, delisting, and upstream fetch', async () => {
  const canonical = '/dokument/XXVIII/NRSITZ/32/fnameorig_1740953.html';
  const delisted = '/dokument/XXVIII/NRSITZ/63/fnameorig_1740953.html';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots('/dokument/XXVIII/NRSITZ/63/');
    expect(url.pathname + url.search + url.hash).toBe(canonical);
    return html(
      '<p class="randnummer" id="62" title="Debatte">RN/62</p><p>Redebeitrag im Protokoll.</p>',
    );
  });

  const lower = await runToolContract(getDocument, {
    url: `${origin}/dokument/xxviii/nrsitz/32/fnameorig_1740953.html#62`,
  });
  expect(lower.structuredContent).toMatchObject({
    found: true,
    url: origin + canonical,
    section: { id: 'rn-62', rn: '62', url: `${origin}${canonical}#62` },
    markdown: '### RN/62 Debatte\n\nRedebeitrag im Protokoll.',
  });
  expect(contentText(lower)).toContain(origin + canonical);
  expect(contentText(lower)).toContain('Redebeitrag im Protokoll.');

  const mixed = await runToolContract(getDocument, {
    url: `${origin}/DOKUMENT/xxviii/nrsitz/32/fnameorig_1740953.html#62`,
  });
  expect(mixed.structuredContent).toMatchObject({
    found: true,
    url: origin + canonical,
    section: { id: 'rn-62', rn: '62' },
  });

  const withdrawn = await runToolContract(getDocument, {
    url: '/dokument/xxviii/nrsitz/63/fnameorig_1740953.html',
  });
  expect(withdrawn.structuredContent).toMatchObject({
    found: false,
    reason: 'delisted',
    url: origin + delisted,
  });
  expect(contentText(withdrawn)).toContain('delisted');

  const excluded = await runToolContract(getDocument, {
    url: '/dokument/xxviii/sn/7/fname_702.html',
  });
  expect(excluded.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.Forbidden, data: { reason: 'not_licensed' } },
  });
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  '/dokument/xxviii/a-vf/1/00938/TO_16964577.html',
  '/DOKUMENT/br/a-ju-br/1/00114/TO_17040530.pdf',
])('rejects lowercase committee agenda %s as not_licensed before fetching', async (path) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url: origin + path });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.Forbidden, data: { reason: 'not_licensed' } },
  });
  expect(contentText(result)).toContain('Open the committee agenda on Parliament’s website.');
  expect(request).not.toHaveBeenCalled();
});

it.each([
  '/dokument/xxviii/a-ju-br/1/00114/TO_17040530.html',
  '/dokument/br/a-vf/1/00938/TO_16964577.pdf',
  '/dokument/xxviii/a-vf/1/00938/to_16964577.html',
])('still rejects malformed lowercase committee agenda %s as invalid_identifier', async (url) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
  });
  expect(request).not.toHaveBeenCalled();
});

it('allows SEITE_<digits>.html sitting pages while preserving filename case', async () => {
  const seite = '/dokument/XXIII/NRSITZ/72/SEITE_0102.html';
  const lowerFilename = '/dokument/XXIII/NRSITZ/72/seite_0102.html';
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    if (url.pathname === seite) return html('<p>Seite 102 des Stenographischen Protokolls.</p>');
    expect(url.pathname).toBe(lowerFilename);
    return new Response(null, { status: 404 });
  });
  const ok = await runToolContract(getDocument, {
    url: '/dokument/xxiii/nrsitz/72/SEITE_0102.html',
  });
  expect(ok.structuredContent).toMatchObject({
    found: true,
    url: origin + seite,
    markdown: 'Seite 102 des Stenographischen Protokolls.',
  });
  expect(contentText(ok)).toContain('Seite 102 des Stenographischen Protokolls.');

  const missing = await runToolContract(getDocument, { url: lowerFilename });
  expect(missing.structuredContent).toMatchObject({
    found: false,
    reason: 'not_found',
    url: origin + lowerFilename,
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it('indexes and resolves #RU_ and #R_ speech anchors across pre-XXVIII protocol shapes', async () => {
  const oldProtocol = '/dokument/XXVII/NRSITZ/249/fnameorig_1660279.html';
  const filler = 'ä'.repeat(20005);
  // Verbatim Parliament HTML patterns from XXVII/NRSITZ/249, XXVI/NRSITZ/88, and XXV/NRSITZ/100.
  const body = `
    <p class="RB"><a name="RU_315527">16.28<span style="display:none">.50</span></a></p>
    <p class="StandardRB"><a name="R_315527_4"><b><span style="display:none"><!--x--></span>Abgeordneter </b></a><b><a href="/WWER/PAD_51571/index.shtml">Mag.&nbsp;Harald&nbsp;Stefan</a></b> (FPÖ)<span style="display:none"><!--x--></span>: Sehr geehrter Herr Präsident!</p>
    <div class="WordSection216">
      <p class="RB"><a name="RU_315541"></a></p><a name="RU_315541">\n</a><a name="Seite_0397.html"></a><hr><span class="threecol textleft">Nationalrat, XXVII.GP</span><hr>
      <p class="RB">17.22<span style="display:none">.06</span></p>
      <p class="StandardRB"><a name="R_315541_3"><b><span style="display:none"><!--x--></span>Abgeordnete </b></a><b><a href="/WWER/PAD_83059/index.shtml">Mag.&nbsp;Michaela&nbsp;Steinacker</a></b> (ÖVP)<span style="display:none"><!--x--></span>: Frau Präsidentin!</p>
      <h2>Zwischenüberschrift in Rede</h2>
      <p>Weiterer Absatz der Rede.</p>
    </div>
    <p class="MsoNormal"><b>Präsidentin <a href="/WWER/PAD_00145/index.shtml">Doris&nbsp;Bures</a>:</b> Zu Wort gemeldet ist Herr Abgeordneter Markus Vogl.&nbsp;– Bitte.<a name="RU_207212"> </a></p>
    <p class="StandardRB"><a name="R_207212_9"><b><span lang="DE" style="display:none"><!--x--></span></b></a><b><span lang="DE">Abgeordneter <a href="/WWER/PAD_83116/index.shtml">Ing.&nbsp;Markus&nbsp;Vogl</a></span></b> (SPÖ): Sehr geehrte Frau Präsidentin!</p>
    <p class="RB"><a name="RU_146559"><span style="display:none">&nbsp;</span></a></p>
    <p class="StandardRB"><a name="R_146559_2"><b><span lang="DE" style="display:none"><!--x--></span></b></a><b><span lang="DE">Abgeordneter <a href="/WWER/PAD_16234/index.shtml">Johann&nbsp;Höfinger</a></span></b> (ÖVP): Hohes Haus!</p>
    <p style="display:none"><a name="RU_999001">HiddenTextLeak</a></p>
    <p><a name="R_999001_1">Schriftliche Anfrage 3000/J</a>: ExcludedQuestionSubject</p>
    <p>Sichtbarer Absatz ohne Rednerlabel.</p>
    <p class="RB"><a name="RU_999002"></a></p>
    <p>${filler} Ende.</p>
    <p class="RB"><a name="RU_999003"></a></p>
  `;
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search + url.hash).toBe(oldProtocol);
    return html(body);
  });

  const overview = await runToolContract(getDocument, { url: oldProtocol });
  expect(overview.structuredContent).toMatchObject({
    found: true,
    outline: [
      {
        id: 'ru-315527',
        label: 'Abgeordneter Mag. Harald Stefan (FPÖ)',
        rn: null,
        url: `${origin}${oldProtocol}#RU_315527`,
      },
      {
        id: 'ru-315541',
        label: 'Abgeordnete Mag. Michaela Steinacker (ÖVP)',
        rn: null,
        url: `${origin}${oldProtocol}#RU_315541`,
      },
      {
        id: 'ru-207212',
        label: 'Abgeordneter Ing. Markus Vogl (SPÖ)',
        rn: null,
        url: `${origin}${oldProtocol}#RU_207212`,
      },
      {
        id: 'ru-146559',
        label: 'Abgeordneter Johann Höfinger (ÖVP)',
        rn: null,
        url: `${origin}${oldProtocol}#RU_146559`,
      },
      {
        id: 'ru-999001',
        label: 'RU_999001',
        rn: null,
        url: `${origin}${oldProtocol}#RU_999001`,
      },
      {
        id: 'ru-999002',
        label: 'RU_999002',
        rn: null,
        url: `${origin}${oldProtocol}#RU_999002`,
      },
      {
        id: 'section-7',
        label: 'Section 7',
        rn: null,
        url: origin + oldProtocol,
      },
      {
        id: 'ru-999003',
        label: 'RU_999003',
        rn: null,
        url: `${origin}${oldProtocol}#RU_999003`,
      },
    ],
  });
  expect(contentText(overview)).toContain('Abgeordneter Mag. Harald Stefan (FPÖ)');
  expect(contentText(overview)).not.toMatch(/HiddenTextLeak|ExcludedQuestionSubject|3000\/J/);

  // Resolve by #RU_, #R_, lowercase path + #RU_, and matching section ID
  for (const input of [
    { url: `${oldProtocol}#RU_315541` },
    { url: `${oldProtocol}#R_315541_3` },
    { url: `${oldProtocol}#R_315541_3`, section: 'ru-315541' },
    { url: '/dokument/xxvii/nrsitz/249/fnameorig_1660279.html#RU_315541', section: 'ru-315541' },
    { url: oldProtocol, section: 'ru-315541' },
  ]) {
    const selected = await runToolContract(getDocument, input);
    expect(selected.structuredContent).toMatchObject({
      found: true,
      url: origin + oldProtocol,
      section: {
        id: 'ru-315541',
        label: 'Abgeordnete Mag. Michaela Steinacker (ÖVP)',
        rn: null,
        url: `${origin}${oldProtocol}#RU_315541`,
      },
      markdown: expect.stringContaining('## Zwischenüberschrift in Rede'),
      next_section: 'ru-207212',
    });
    expect(selected.structuredContent).toMatchObject({
      markdown: expect.stringContaining('Doris Bures'),
    });
    expect(contentText(selected)).toContain('Mag. Michaela Steinacker');
  }

  // Chair text before end-of-paragraph RU_207212 stayed in ru-315541, not ru-207212
  const vogl = await runToolContract(getDocument, { url: `${oldProtocol}#RU_207212` });
  expect(vogl.structuredContent).toMatchObject({
    markdown: expect.stringContaining('Ing. Markus Vogl'),
  });
  expect(vogl.structuredContent).toMatchObject({
    markdown: expect.not.stringContaining('Doris Bures'),
  });

  // Restricted/hidden anchor fallback
  const fallback = await runToolContract(getDocument, { url: `${oldProtocol}#RU_999001` });
  expect(fallback.structuredContent).toMatchObject({
    section: { id: 'ru-999001', label: 'RU_999001', rn: null },
    markdown: 'Sichtbarer Absatz ohne Rednerlabel.',
  });
  expect(contentText(fallback)).not.toMatch(/HiddenTextLeak|ExcludedQuestionSubject|3000\/J/);

  // Absent speech ID -> unknown_section
  for (const input of [
    { url: `${oldProtocol}#RU_404404` },
    { url: `${oldProtocol}#R_404404_1` },
    { url: oldProtocol, section: 'ru-404404' },
  ]) {
    const absent = await runToolContract(getDocument, input);
    expect(absent.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'unknown_section' } },
    });
  }

  // Selector mismatch and non-protocol URL -> invalid_identifier (before any new fetch)
  for (const input of [
    { url: `${oldProtocol}#RU_315527`, section: 'ru-315541' },
    { url: `${oldProtocol}#R_315541_3`, section: 'rn-130' },
    { url: `${document}#RU_315527` },
    { url: `${document}#R_315541_3` },
    { url: '/dokument/XXVII/NRSITZ/249/imfname_1660279.pdf#RU_315527' },
  ]) {
    const bad = await runToolContract(getDocument, input);
    expect(bad.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
    });
  }
  expect(request).toHaveBeenCalledTimes(2);
});

it('keeps non-RN headings inside open RN sections and renders <br> headings on one ATX line', async () => {
  const sitting35 = '/dokument/XXVIII/NRSITZ/35/fnameorig_1761395.html';
  const filler = 'ä'.repeat(19995);
  // Verbatim Parliament HTML snippets from XXVIII/NRSITZ/35/fnameorig_1761395.html
  const body = `
    <h1>Stenographisches<br>Protokoll</h1>
    <p class="_IV_Überschrift_1">35. Sitzung des Nationalrates der Republik Österreich&nbsp;<br>XXVIII. Gesetzgebungsperiode<br>Mittwoch, 9. Juli 2025</p>
    <p>${filler}</p>
    <p class="randnummer" id="4" title="Präsidium">RN/4</p>
    <h1>Präsidium</h1>
    <p>&nbsp;</p>
    <p class="randnummer-placeholder-value randnummer" id="4.1" title="Präsidium">RN/4.1</p>
    <p class="_ZM">Vertretung von Mitgliedern der Bundesregierung</p>
    <p class="randnummer-placeholder-value randnummer" id="62.3" title="Abstimmung">RN/62.3</p>
    <h2>Sitzungsunterbrechung von 14.07 Uhr bis 14.12 Uhr</h2>
    <p><i>(Die zuständigen Bediensteten nehmen die Stimmenzählung vor.)</i></p>
    <h2>Fortsetzung der Abstimmung, Ergebnis der namentlichen Abstimmung</h2>
    <p><strong>Präsidentin </strong><a target="_blank" href="https://www.parlament.gv.at/person/145" rel="noreferrer noopener"><span class="generated"><strong>Doris Bures</strong></span></a><strong>:</strong> Meine sehr geehrten Damen und Herren, ich nehme die unterbrochene Sitzung wieder auf und gebe das Abstimmungsergebnis bekannt:&nbsp;</p>
    <p>Abgegebene Stimmen: <strong>176;</strong> davon <strong>„Ja“</strong>-Stimmen: <strong>105,</strong> <strong>„Nein“</strong>-Stimmen: <strong>71.</strong>&nbsp;</p>
    <p>Der Gesetzentwurf in 164 der Beilagen ist somit in dritter Lesung <strong>mehrheitlich angenommen.</strong>&nbsp;</p>
    <p class="randnummer-placeholder-value randnummer" id="62.4" title="Abstimmung">RN/62.4</p>
    <p><i>Mit „Ja“ stimmten die Abgeordneten:</i></p>
  `;
  stubParliament((url) => (url.pathname === '/robots.txt' ? robots() : html(body)));

  const overview = await runToolContract(getDocument, { url: sitting35 });
  expect(overview.structuredContent).toMatchObject({
    outline: [
      { id: 'section-1', label: 'Stenographisches Protokoll', rn: null },
      {
        id: 'section-2',
        label:
          '35. Sitzung des Nationalrates der Republik Österreich XXVIII. Gesetzgebungsperiode Mittwoch, 9. Juli 2025',
        rn: null,
      },
      { id: 'section-3', label: 'Section 3', rn: null },
      { id: 'rn-4', label: 'RN/4 Präsidium', rn: '4' },
      { id: 'rn-4.1', label: 'RN/4.1 Präsidium', rn: '4.1' },
      { id: 'rn-62.3', label: 'RN/62.3 Abstimmung', rn: '62.3', size_bytes: 614 },
      { id: 'rn-62.4', label: 'RN/62.4 Abstimmung', rn: '62.4' },
    ],
  });

  const s1 = await runToolContract(getDocument, { url: sitting35, section: 'section-1' });
  expect(s1.structuredContent).toMatchObject({ markdown: '# Stenographisches Protokoll' });
  expect(contentText(s1)).toContain('# Stenographisches Protokoll');

  const s2 = await runToolContract(getDocument, { url: sitting35, section: 'section-2' });
  expect(s2.structuredContent).toMatchObject({
    markdown:
      '## 35\\. Sitzung des Nationalrates der Republik Österreich XXVIII. Gesetzgebungsperiode Mittwoch, 9. Juli 2025',
  });
  expect(contentText(s2)).toContain(
    '## 35\\. Sitzung des Nationalrates der Republik Österreich XXVIII. Gesetzgebungsperiode Mittwoch, 9. Juli 2025',
  );

  const rn4 = await runToolContract(getDocument, { url: `${sitting35}#4` });
  expect(rn4.structuredContent).toMatchObject({
    section: { id: 'rn-4', rn: '4' },
    next_section: 'rn-4.1',
    markdown: '### RN/4 Präsidium\n\n# Präsidium',
  });

  const rn623 = await runToolContract(getDocument, { url: `${sitting35}#62.3` });
  expect(rn623.structuredContent).toMatchObject({
    section: { id: 'rn-62.3', rn: '62.3', size_bytes: 614 },
    next_section: 'rn-62.4',
    markdown: expect.stringContaining('## Sitzungsunterbrechung von 14.07 Uhr bis 14.12 Uhr'),
  });
  expect(rn623.structuredContent).toMatchObject({
    markdown: expect.stringContaining(
      '## Fortsetzung der Abstimmung, Ergebnis der namentlichen Abstimmung',
    ),
  });
  expect(rn623.structuredContent).toMatchObject({
    markdown: expect.stringContaining('**176;**'),
  });
  expect(contentText(rn623)).toContain('mehrheitlich angenommen.');
});

it.each([
  '/dokument/XXVII/I/2238/fnameorig_1627077.html#TEXTOBJ_305488',
  '/dokument/XXVII/NRSITZ/233/imfname_1627077.pdf#TEXTOBJ_305488',
  '/dokument/XXV/I/1500/fnameorig_635030.html#Seite_0071.html',
  '/dokument/XXV/NRSITZ/165/imfname_635030.pdf#Seite_0071.html',
  '/dokument/XXVII/NRSITZ/233/fnameorig_1627077.html#TEXTOBJ_',
  '/dokument/XXVII/NRSITZ/233/fnameorig_1627077.html#Seite_0071.pdf',
  '/dokument/XXVIII/A-VF/1/00938/TO_16964577.html#TEXTOBJ_305488',
])('rejects invalid or non-protocol stage anchor %s before fetching', async (url) => {
  const request = stubParliament(() => {
    throw new Error('Unexpected request');
  });
  const result = await runToolContract(getDocument, { url });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
  });
  expect(request).not.toHaveBeenCalled();
});

it('resolves #TEXTOBJ_ and #Seite_ stage protocol fragments without altering default outlines', async () => {
  const stageProtocol = '/dokument/XXVII/NRSITZ/233/fnameorig_1627077.html';
  const fillerA = 'ä'.repeat(19800); // ~39,600 bytes -> fills section-1 almost to 40,000
  const fillerB = 'ö'.repeat(3000); // ~6,000 bytes -> section-2 (merges with tail of section-1)
  const fillerC = 'ü'.repeat(18000); // ~36,000 bytes -> section-3 (would exceed 40,000 if merged)
  const body = `
    <p>${fillerA}</p>
    <p class="ZM"><a name="TEXTOBJ_305488"><span style="display:none">10.04.34</span></a>*****</p>
    <p>${fillerB} Ende Abschnitt zwei.</p>
    <p>${fillerC} Abschnitt drei.</p>
    <p class="RB"><a name="RU_305478">10.10</a></p>
    <p class="StandardRB"><a name="R_305478_1">Abgeordneter Max Muster (ÖVP)</a>: Erste Rede.</p>
    <p class="MsoNormal"><a name="TEXTOBJ_315581"><span style="display:none">18.02.18</span></a></p>
    <p class="MsoNormal"><b>Präsidentin Doris Bures:</b> Zu Wort ist dazu nun niemand mehr gemeldet. Die Debatte ist geschlossen.</p>
    <p class="MsoNormal"><span>Als Berichterstatterin ist mir Frau Bundesrätin Viktoria Hutter namhaft gemacht. – Ich bitte um den Bericht. </span><a name="TEXTOBJ_316118"><i><span style="display:none">12.41.49</span></i></a></p>
    <p class="MsoNormal"><b>Berichterstatterin Viktoria Hutter:</b> Ich bringe den Bericht des Ausschusses.</p>
    <p class="RB"><a name="RU_305490">11.00</a></p>
    <p class="StandardRB"><a name="R_305490_1">Abgeordnete Eva Beispiel (SPÖ)</a>: Zweite Rede.</p>
    <a name="Seite_0071.html"></a><hr><span class="threecol">Nationalrat, XXV.GP / Seite 71</span><hr>
    <p><a href="/dokument/XXV/J/11639/fname_1.html">RestrictedQuestionLeak</a></p>
    <p><i>Die schriftliche Mitteilung hat folgenden Wortlaut:</i></p>
    <p style="display:none"><a name="TEXTOBJ_999111">HiddenTextLeak</a></p>
    <p>Sichtbarer Absatz nach verstecktem Anker.</p>
    <p class="RB"><a name="RU_305499">12.00</a></p>
    <p class="StandardRB"><a name="R_305499_1">Abgeordneter Karl Schluss (FPÖ)</a>: Letzte Rede.</p>
    <a name="TEXTOBJ_999999"></a>
  `;
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots();
    expect(url.pathname + url.search + url.hash).toBe(stageProtocol);
    return html(body);
  });

  // Unselected outline has ZERO textobj-* or seite-* entries
  const overview = await runToolContract(getDocument, { url: stageProtocol });
  const outline = getDocument.output.parse(overview.structuredContent).outline ?? [];
  expect(outline.map((s) => s.id)).toEqual([
    'section-1',
    'section-2',
    'section-3',
    'ru-305478',
    'ru-305490',
    'ru-305499',
  ]);
  expect(outline.some((s) => s.id.startsWith('textobj-') || s.id.startsWith('seite-'))).toBe(false);

  // 1. Start-of-paragraph TEXTOBJ near end of section-1 merges non-anchored section-2 (<= 40KB),
  //    stops before section-3 (> 40KB combined) -> next_section: 'section-3'
  for (const input of [
    { url: `${stageProtocol}#TEXTOBJ_305488` },
    { url: `${stageProtocol}#textobj_305488`, section: 'textobj-305488' },
    { url: stageProtocol, section: 'textobj-305488' },
  ]) {
    const res = await runToolContract(getDocument, input);
    expect(res.structuredContent).toMatchObject({
      found: true,
      url: origin + stageProtocol,
      section: {
        id: 'textobj-305488',
        rn: null,
        url: `${origin}${stageProtocol}#TEXTOBJ_305488`,
      },
      markdown: expect.stringContaining('Ende Abschnitt zwei.'),
      next_section: 'section-3',
    });
    const parsed = getDocument.output.parse(res.structuredContent);
    expect(parsed.markdown).toMatch(/^\\\*\\\*\\\*\\\*\\\*/);
    expect(parsed.markdown).not.toContain('Abschnitt drei.');
    expect(parsed.markdown).not.toContain('10.04.34');
    expect(contentText(res)).toContain('textobj-305488');
    expect(contentText(res)).toContain('Ende Abschnitt zwei.');
  }

  // 2. Standalone hidden-timestamp TEXTOBJ attaches to following chair paragraph
  const textobj2 = await runToolContract(getDocument, {
    url: `${stageProtocol}#TEXTOBJ_315581`,
  });
  expect(textobj2.structuredContent).toMatchObject({
    section: {
      id: 'textobj-315581',
      rn: null,
      url: `${origin}${stageProtocol}#TEXTOBJ_315581`,
    },
    markdown: expect.stringMatching(
      /^\*\*Präsidentin Doris Bures:\*\* Zu Wort ist dazu nun niemand mehr gemeldet\./,
    ),
    next_section: 'ru-305490',
  });
  expect(getDocument.output.parse(textobj2.structuredContent).markdown).not.toContain(
    'Erste Rede.',
  );
  expect(contentText(textobj2)).toContain('Die Debatte ist geschlossen.');

  // 3. End-of-paragraph TEXTOBJ attaches to the FOLLOWING rapporteur speech, not the preceding chair line
  const textobj3 = await runToolContract(getDocument, {
    url: `${stageProtocol}#TEXTOBJ_316118`,
  });
  expect(textobj3.structuredContent).toMatchObject({
    section: {
      id: 'textobj-316118',
      rn: null,
      url: `${origin}${stageProtocol}#TEXTOBJ_316118`,
    },
    markdown: expect.stringMatching(
      /^\*\*Berichterstatterin Viktoria Hutter:\*\* Ich bringe den Bericht/,
    ),
    next_section: 'ru-305490',
  });
  expect(getDocument.output.parse(textobj3.structuredContent).markdown).not.toContain(
    'Ich bitte um den Bericht',
  );
  expect(contentText(textobj3)).toContain('Ich bringe den Bericht');

  // 4. #Seite_0071.html (and case-insensitive / extensionless variants) preserves zero-padding and strips restricted text
  for (const input of [
    { url: `${stageProtocol}#Seite_0071.html` },
    { url: `${stageProtocol}#SEITE_0071.HTM` },
    { url: `${stageProtocol}#seite_0071`, section: 'seite-0071' },
    { url: stageProtocol, section: 'seite-0071' },
  ]) {
    const seite = await runToolContract(getDocument, input);
    expect(seite.structuredContent).toMatchObject({
      section: {
        id: 'seite-0071',
        rn: null,
        url: `${origin}${stageProtocol}#Seite_0071.html`,
      },
      markdown: expect.stringContaining('Die schriftliche Mitteilung hat folgenden Wortlaut:'),
      next_section: 'ru-305499',
    });
    expect(contentText(seite)).toContain('Seite 71');
    expect(contentText(seite)).not.toMatch(/RestrictedQuestionLeak|HiddenTextLeak|Zweite Rede/);
  }

  // 5. Hidden parent display:none anchor preserved without leaking hidden text
  const hidden = await runToolContract(getDocument, { url: `${stageProtocol}#TEXTOBJ_999111` });
  expect(hidden.structuredContent).toMatchObject({
    section: { id: 'textobj-999111', rn: null, url: `${origin}${stageProtocol}#TEXTOBJ_999111` },
    markdown: 'Sichtbarer Absatz nach verstecktem Anker.',
    next_section: 'ru-305499',
  });
  expect(contentText(hidden)).not.toContain('HiddenTextLeak');

  // 6. Mismatched fragment vs section (including zero-padding mismatch) -> invalid_identifier before fetch
  for (const input of [
    { url: `${stageProtocol}#TEXTOBJ_305488`, section: 'textobj-315581' },
    { url: `${stageProtocol}#Seite_0071.html`, section: 'seite-71' },
    { url: `${stageProtocol}#Seite_0071.html`, section: 'ru-305490' },
  ]) {
    const mismatch = await runToolContract(getDocument, input);
    expect(mismatch.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_identifier' } },
    });
  }

  // 7. Absent or trailing-with-no-block anchor -> unknown_section
  for (const input of [
    { url: `${stageProtocol}#TEXTOBJ_404404` },
    { url: `${stageProtocol}#Seite_9999.html` },
    { url: `${stageProtocol}#TEXTOBJ_999999` },
    { url: stageProtocol, section: 'textobj-404404' },
  ]) {
    const absent = await runToolContract(getDocument, input);
    expect(absent.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'unknown_section' } },
    });
  }
  expect(request).toHaveBeenCalledTimes(2);
});
