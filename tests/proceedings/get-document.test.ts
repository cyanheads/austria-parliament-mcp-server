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
  const section = await runToolContract(getDocument, { url: protocol, section: 'section-2' });
  const markdown = `- Column 1 (rows 1–2): Erster Wert · Column 2: ${large}\n- Columns 2–1001: Zweiter Wert`;
  expect(section.structuredContent).toMatchObject({ markdown, next_section: 'rn-130' });
  expect(contentText(section)).toContain(markdown);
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
