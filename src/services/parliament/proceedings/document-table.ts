/** src/services/parliament/proceedings/document-table.ts — preserve table cells in Markdown. */
import type { Cheerio, CheerioAPI } from 'cheerio';

type Node = ReturnType<Cheerio<never>['contents']>[number];

interface Cell {
  first: number;
  last: number;
  row: number;
  text: string;
  through: number;
}

function span(element: Cheerio<Node>, name: 'colspan' | 'rowspan', max: number) {
  const value = element.attr(name)?.trim();
  return value && /^\d+$/u.test(value) ? Math.min(Number(value), max) : 1;
}

function describeCell(cell: Cell) {
  const column =
    cell.first === cell.last ? `Column ${cell.first}` : `Columns ${cell.first}–${cell.last}`;
  const rows = cell.row === cell.through ? '' : ` (rows ${cell.row}–${cell.through})`;
  return `${column}${rows}: ${cell.text}`;
}

/** Use GFM for headed grids and explicit column positions where GFM cannot express the source. */
export function renderDocumentTable(
  $: CheerioAPI,
  table: Cheerio<Node>,
  renderCell: (cell: Cheerio<Node>) => string,
  nested: boolean,
) {
  const rows: Cell[][] = [];
  let hasHeader = false;
  let width = 0;
  let observedColumns = 0;
  let hasRowSpan = false;
  for (const group of table.children('thead, tbody, tfoot').toArray()) {
    const groupRows = $(group).children('tr').toArray();
    const groupEnd = rows.length + groupRows.length;
    let active: Cell[] = [];
    for (const rowNode of groupRows) {
      const row = rows.length + 1;
      const cells = $(rowNode).children('td, th').toArray();
      if (row === 1 && cells.length) {
        hasHeader =
          $(group).is('thead') ||
          cells.every((cell) => $(cell).is('th:not([scope="row"]):not([scope="rowgroup"])'));
      }
      observedColumns = Math.max(observedColumns, cells.length);
      active = active.filter(({ through }) => through >= row);
      const projected: Cell[] = [];
      let first = 1;
      for (const cellNode of cells) {
        const cell = $(cellNode);
        const columns = Math.max(1, span(cell, 'colspan', 1000));
        const rowSpan = span(cell, 'rowspan', 65534);
        const through = rowSpan === 0 ? groupEnd : Math.min(groupEnd, row + rowSpan - 1);
        for (;;) {
          const overlap = active.find(
            ({ first: start, last }) => start < first + columns && last >= first,
          );
          if (!overlap) break;
          first = overlap.last + 1;
        }
        const last = first + columns - 1;
        const entry = { first, last, row, through, text: renderCell(cell) };
        projected.push(entry);
        if (through > row) {
          hasRowSpan = true;
          active.push(entry);
        }
        first = last + 1;
        width = Math.max(width, last);
      }
      rows.push(projected);
    }
  }
  const caption = table.children('caption').first();
  const captionText = caption.length ? renderCell(caption) : '';
  if (!rows.some((row) => row.length)) return captionText;

  /** Keep the serialized grid proportional to actual columns even when a span claims more. */
  const sparse = hasRowSpan || width > observedColumns;
  function grid(row: Cell[]) {
    const values: string[] = Array.from({ length: width }, () => '');
    for (const cell of row) values[cell.first - 1] = cell.text;
    return values;
  }

  let body: string;
  if (nested) {
    body = rows
      .filter((row) => row.length)
      .map((row) => `⟨${(sparse ? row.map(describeCell) : grid(row)).join(' · ')}⟩`)
      .join('<br>');
  } else if (hasHeader && !sparse) {
    const pipeRow = (values: string[]) => `| ${values.join(' | ')} |`;
    const rendered = rows.map((row) => pipeRow(grid(row)));
    rendered.splice(1, 0, pipeRow(Array.from({ length: width }, () => '---')));
    body = rendered.join('\n');
  } else {
    body = rows
      .filter((row) => row.length)
      .map((row) => `- ${row.map(describeCell).join(' · ')}`)
      .join('\n');
  }
  return captionText ? `${captionText}${nested ? '<br>' : '\n\n'}${body}` : body;
}
