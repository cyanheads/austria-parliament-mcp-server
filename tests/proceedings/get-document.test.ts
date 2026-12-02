/** @fileoverview Licensed Markdown conversion, section navigation, and typed document outcomes. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
    'Präsidium: Ende der Rede.',
  ].join('\n\n');
  expect(result.structuredContent).toMatchObject({
    found: true,
    url: origin + protocol,
    markdown,
    size_bytes: Buffer.byteLength(markdown),
    source: { url: origin + protocol, credit: expect.stringContaining('parliamentary free work') },
  });
  expect(contentText(result)).toContain(markdown);
  expect(contentText(result)).not.toMatch(
    /HeaderLeak|NavLeak|HiddenLeak|ScriptLeak|Excluded|QuestionAttachment|javascript:/,
  );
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
    });
    expect(contentText(selected)).toContain(markdown);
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

it('reports direct PDF, delisted, missing, incompatible, and forbidden documents distinctly', async () => {
  const pdf = document.replace('.html', '.pdf');
  const delisted = document.replace('702', '703');
  const incompatible = document.replace('702', '704');
  const negotiatedPdf = document.replace('702', '705');
  const request = stubParliament((url) => {
    if (url.pathname === '/robots.txt') return robots(delisted);
    if (url.pathname === document) return new Response(null, { status: 404 });
    if (url.pathname === negotiatedPdf)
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
    [pdf, true, 'format_unavailable'],
    [delisted, false, 'delisted'],
    [document, false, 'not_found'],
    [negotiatedPdf, true, 'format_unavailable'],
  ] as const) {
    const result = await runToolContract(getDocument, { url });
    expect(result.structuredContent).toMatchObject({
      found,
      reason,
      url: origin + url,
      source: { url: origin + url },
    });
    expect(contentText(result)).toContain(reason);
    expect(contentText(result)).toContain(`](<${origin}${url}>)`);
  }
  const bad = await runToolContract(getDocument, { url: incompatible });
  expect(bad.structuredContent).toMatchObject({
    error: {
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'upstream_contract' },
    },
  });
  expect(contentText(bad)).toContain('retain the request ID');
  expect(request).toHaveBeenCalledTimes(4);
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
