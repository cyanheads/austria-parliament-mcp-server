/** Filter-251 speech-index projection and pagination. */
import { z } from '@cyanheads/mcp-ts-core';
import {
  beyondEndNotice,
  isoDate,
  linksOf,
  textOf,
  upstreamContract,
  viennaTimestamp,
} from '../common.js';
import { ORIGIN } from '../parliament-origin.js';
import { trySittingPath } from '../proceedings/sitting-path.js';
import { containsRestrictedLabel } from '../restricted-record.js';
import type { Delistings, ParliamentSource } from '../source.js';
import { chamberSchema, type speechesSchema } from './member-schemas.js';

const speechRow = z.object({
  GREMIUM: z.string(),
  GP_CODE: z.string(),
  SITZUNG: z.string(),
  Rede: z.string().nullish(),
  fromDate: z.string(),
  PAD_INTERN: z.union([z.string(), z.number()]).optional(),
  '#6': z.string().nullish(),
  '#7': z.string().nullish(),
});

const chamberAliases = new Map<string, 'NR' | 'BR'>([
  ['N', 'NR'],
  ['B', 'BR'],
]);
const uncheckedLinks: Delistings = { blocked: () => false };

function agendaLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const label = textOf(raw);
  return !label ||
    containsRestrictedLabel(raw) ||
    containsRestrictedLabel(label) ||
    /[\p{L}-]*anfragen?(?![\p{L}\p{N}])/iu.test(label)
    ? null
    : label;
}

function parliamentLink(
  html: string,
  route: 'sitzung' | 'gegenstand' | 'dokument' | 'aktuelles/mediathek',
) {
  return linksOf(html, uncheckedLinks).find(({ url }) => url.startsWith(`${ORIGIN}/${route}/`));
}

function positionOf(protocol: URL | null, video: URL | null) {
  const timestamp = video?.searchParams.get('TS');
  // Video timestamps are Unix seconds, whereas the per-speech file name stores its local time.
  let seconds: number | null = null;
  if (timestamp && /^\d{1,11}$/.test(timestamp)) {
    const local = viennaClock.format(new Date(Number(timestamp) * 1000));
    const [hour, minute, second] = local.split(':').map(Number);
    if (hour !== undefined && minute !== undefined && second !== undefined) {
      seconds = hour * 3600 + minute * 60 + second;
    }
  }
  const clockMatch = protocol && /\/(?:[A-Z]+_-_)?(\d\d)_(\d\d)_(\d\d)_/.exec(protocol.pathname);
  if (seconds === null && clockMatch) {
    seconds = Number(clockMatch[1]) * 3600 + Number(clockMatch[2]) * 60 + Number(clockMatch[3]);
  }
  const anchor = protocol && /^#(?:RN\/)?(\d+)$/i.exec(protocol.hash);
  return { seconds, paragraph: anchor ? Number(anchor[1]) : null };
}

const viennaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Vienna',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Return the requested speech-index page with allowed sitting and speech links. */
export async function memberSpeeches(
  source: ParliamentSource,
  policy: Delistings,
  pad: string,
  { page, limit: requestedLimit, period }: { page: number; limit: number; period?: string },
  signal: AbortSignal,
): Promise<z.infer<typeof speechesSchema>> {
  const { rows, lastSync } = await source.filter(
    251,
    { PAD_INTERN: [pad] },
    { showAll: true },
    signal,
  );
  const ordered = rows
    .map((row, index) => {
      const parsed = speechRow.safeParse(row);
      if (!parsed.success) upstreamContract('Parliament returned an invalid speech index row.');
      const raw = parsed.data;
      const chamber = chamberSchema.safeParse(chamberAliases.get(raw.GREMIUM) ?? raw.GREMIUM);
      const date = z.iso.date().safeParse(isoDate(raw.fromDate));
      const sitting = textOf(raw.SITZUNG);
      if (
        !chamber.success ||
        !date.success ||
        !sitting ||
        (raw.PAD_INTERN !== undefined && String(raw.PAD_INTERN) !== pad)
      ) {
        upstreamContract('Parliament returned an inconsistent member speech identity or date.');
      }
      const sourceSittingUrl =
        parliamentLink(raw.SITZUNG, 'sitzung')?.url ??
        parliamentLink(raw.SITZUNG, 'gegenstand')?.url;
      const identity = sourceSittingUrl
        ? trySittingPath(new URL(sourceSittingUrl).pathname)
        : undefined;
      const sittingUrl = identity ? ORIGIN + identity.path : null;
      const protocolUrl = parliamentLink(raw['#6'] ?? '', 'dokument')?.url ?? null;
      const videoUrl = parliamentLink(raw['#7'] ?? '', 'aktuelles/mediathek')?.url ?? null;
      const sittingNumber = identity?.number ?? Number(/^\s*(\d+)/.exec(sitting)?.[1]);
      const position = positionOf(
        protocolUrl ? new URL(protocolUrl) : null,
        videoUrl ? new URL(videoUrl) : null,
      );
      return {
        index,
        sittingNumber: Number.isSafeInteger(sittingNumber) ? sittingNumber : 0,
        ...position,
        blocked: sittingUrl !== null && policy.blocked(sittingUrl),
        item: {
          chamber: chamber.data,
          period: raw.GP_CODE,
          sitting,
          sitting_url: sittingUrl,
          date: date.data,
          agenda_label: agendaLabel(raw.Rede),
          protocol_url: protocolUrl && !policy.blocked(protocolUrl) ? protocolUrl : null,
          video_url: videoUrl && !policy.blocked(videoUrl) ? videoUrl : null,
        },
      };
    })
    .filter((entry) => period === undefined || entry.item.period === period)
    .sort(
      (a, b) =>
        b.item.date.localeCompare(a.item.date) ||
        b.sittingNumber - a.sittingNumber ||
        a.item.chamber.localeCompare(b.item.chamber) ||
        a.item.period.localeCompare(b.item.period) ||
        (a.seconds ?? Infinity) - (b.seconds ?? Infinity) ||
        (a.paragraph ?? Infinity) - (b.paragraph ?? Infinity) ||
        a.index - b.index,
    );

  const count = ordered.length;
  const limit = Math.min(requestedLimit, 100);
  const offset = (page - 1) * limit;
  const candidates = ordered.slice(offset, offset + limit);
  const items = candidates
    .filter((candidate) => !candidate.blocked)
    .map((candidate) => candidate.item);
  const withheld = candidates.length - items.length;
  const notices: string[] = [];
  if (requestedLimit > limit) notices.push('The requested limit was clamped to 100.');
  if (period !== undefined && !count) {
    notices.push(`No plenary speeches matched period ${period} for this member.`);
  }
  if (count && !candidates.length) notices.push(beyondEndNotice);
  return {
    ...(period !== undefined ? { period } : {}),
    items,
    count,
    page,
    limit,
    next_page: offset + limit < count ? page + 1 : null,
    withheld,
    ...(withheld ? { withheld_reason: 'delisted' } : {}),
    data_as_of: lastSync ? viennaTimestamp(lastSync) : null,
    notices,
    source: {
      publisher: 'Parlament Österreich',
      url: `${ORIGIN}/Filter/api/filter/data/251`,
      license:
        'Parliament website terms for political reporting, political education, and private non-commercial use',
      license_url: `${ORIGIN}/services/hilfe/nutzungsbedingungen/index.html`,
    },
  };
}
