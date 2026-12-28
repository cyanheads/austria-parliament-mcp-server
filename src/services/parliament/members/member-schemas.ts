/** Member records and member-specific pagination schemas. */
import { z } from '@cyanheads/mcp-ts-core';

/** Supported parliamentary chambers and historical assemblies. */
export const chamberSchema = z
  .enum(['NR', 'BR', 'PN', 'KN'])
  .describe(
    'NR Nationalrat, BR Bundesrat, PN Provisorische Nationalversammlung, or KN Konstituierende Nationalversammlung.',
  );

/** Decimal person identifier used in the Parliament register. */
export const padSchema = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .describe('Decimal Parliament person identifier from atparl_search_members.');

/** List controls for member roster search (`atparl_search_members`). */
export const memberPaginationInput = {
  page: z.number().int().positive().default(1).describe('One-based page number'),
  limit: z
    .number()
    .int()
    .positive()
    .default(25)
    .describe(
      'Candidate records per page. Maximum effective size is 800, with a notice when reduced.',
    ),
};

/** Optional list controls for member plenary speeches (`atparl_get_member`). */
export const speechPaginationInput = {
  page: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('One-based speech page, defaults to 1 when speeches are included'),
  limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Candidate speech entries per page when include_speeches is true. Defaults to 25, with a maximum effective size of 1,300 and a notice when reduced.',
    ),
};

/** Pagination metadata for member and speech lists. */
export const paginationOutput = {
  count: z.number().int().nonnegative().describe('Total candidate count before delistings'),
  page: z.number().int().positive().describe('Requested page number'),
  limit: z.number().int().positive().describe('Effective page size'),
  next_page: z.number().int().positive().nullable().describe('Next candidate page, when available'),
  withheld: z
    .number()
    .int()
    .nonnegative()
    .describe('Number of delisted rows withheld from this page'),
  withheld_reason: z.literal('delisted').optional().describe('Reason rows were withheld'),
  data_as_of: z
    .string()
    .nullable()
    .describe(
      'When Parliament last synchronized this index, with Austrian offset. Null when unavailable.',
    ),
  notices: z.array(z.string()).describe('Page size and availability notices'),
};

/** Attribution for member data and the speech website index. */
export const memberSourceSchema = z.object({
  publisher: z.literal('Parlament Österreich').describe('Source publisher'),
  url: z.string().describe('Source URL'),
  license: z.string().describe('Applicable licence or website terms'),
  license_url: z.string().describe('URL of the applicable licence or terms'),
});

/** Standard source credit for licensed member register data. */
export function memberCredit(url: string) {
  return {
    publisher: 'Parlament Österreich' as const,
    url,
    license: 'CC BY 4.0 (normalized)',
    license_url: 'https://creativecommons.org/licenses/by/4.0/',
  };
}

/** A single chamber mandate from the searchable member register. */
export const mandateSchema = z
  .object({
    chamber: chamberSchema,
    period: z.string().describe('Legislative period or exact historical era label'),
    from: z.iso.date().nullable().describe('Mandate start date'),
    to: z.iso.date().nullable().describe('Mandate end date, null for open intervals'),
    constituency: z.string().nullable().describe('Constituency as recorded by Parliament'),
    bundesland: z.string().nullable().describe('Federal state or nationwide nomination'),
    club: z.string().nullable().describe('Full parliamentary club name'),
    electoral_party: z
      .string()
      .nullable()
      .describe('Full electoral party name including source abbreviation'),
  })
  .describe('One parliamentary mandate');

/** One role as published by the committee membership register. */
export const committeeRole = z
  .object({
    name: z.string().describe('Committee name in the membership register'),
    code: z
      .string()
      .describe(
        'Committee path. Only codes listed by atparl_list_reference support roster search.',
      ),
    chamber: z.enum(['NR', 'BR']).describe('Committee chamber'),
    period: z.string().describe('Nationalrat legislative period or BR for a Bundesrat committee'),
    role: z.string().describe('Published committee function'),
    from: z.iso.date().describe('First day of service'),
    to: z.iso.date().nullable().describe('Last day of service, null for an open role'),
  })
  .describe('One committee role and tenure');

/** Indexed person with the recorded mandate history. */
export const memberSummarySchema = z
  .object({
    pad: padSchema,
    name: z.string().describe('Member name in the index'),
    former_names: z.array(z.string()).describe('Recorded former names'),
    active: z.boolean().nullable().describe('Whether the person is marked active'),
    url: z.string().describe('Official person record URL'),
    committees: z
      .array(committeeRole)
      .optional()
      .describe('Qualifying roles on the requested committee'),
    mandates: z
      .array(mandateSchema)
      .describe('Recorded mandates, including other periods and chambers'),
  })
  .describe('One indexed member');

/** Licensed biographical fields from a person record. */
export const biographySchema = z.object({
  birth_date: z.iso.date().optional().describe('Birth date'),
  birth_place: z.string().optional().describe('Birthplace'),
  occupation: z.string().optional().describe('Occupation'),
  career: z.array(z.string()).optional().describe('Career entries'),
  education: z.array(z.string()).optional().describe('Education entries'),
});

/** Mandate and function history from a person record. */
export const memberFunctionSchema = z
  .object({
    label: z.string().describe('Published mandate or function label'),
    mandate: z.string().nullable().describe('Mandate designation'),
    function: z.string().nullable().describe('Function designation'),
    chamber: chamberSchema.nullable().describe('Chamber or historical assembly, if applicable'),
    period: z.string().nullable().describe('Published legislative period or period range'),
    from: z.iso.date().nullable().describe('Mandate start date'),
    to: z.iso.date().nullable().describe('Mandate end date, null for open intervals'),
    function_from: z.iso.date().nullable().describe('Function start date'),
    function_to: z.iso.date().nullable().describe('Function end date, null for open intervals'),
    active: z.boolean().nullable().describe('Whether the mandate or function is active'),
    club: z.string().nullable().describe('Parliamentary club'),
    electoral_party: z.string().nullable().describe('Electoral party'),
    constituency: z.string().nullable().describe('Constituency or appointing state parliament'),
  })
  .describe('One mandate or public function');

/** Paginated entries from the Parliament website speech index. */
export const speechesSchema = z.object({
  period: z
    .string()
    .optional()
    .describe('Canonical legislative period filter applied to the speech list, when supplied.'),
  ...paginationOutput,
  source: memberSourceSchema.describe('Speech-index source and website terms'),
  items: z
    .array(
      z
        .object({
          chamber: chamberSchema,
          period: z.string().describe('Period or chamber code from the speech index'),
          sitting: z.string().describe('Published sitting reference'),
          sitting_url: z.string().nullable().describe('Canonical URL for atparl_get_sitting'),
          date: z.iso.date().describe('Date of the speech in Austria'),
          agenda_label: z.string().nullable().describe('Agenda label where available for reuse'),
          protocol_url: z
            .string()
            .nullable()
            .describe('Protocol URL with speech anchor when published'),
          video_url: z.string().nullable().describe('Link to the Parliament video index'),
        })
        .describe('One plenary speech reference'),
    )
    .describe('Plenary speeches on this page'),
});
