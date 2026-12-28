/** Parliament history payloads and the licensed item detail schema. */
import { z } from '@cyanheads/mcp-ts-core';
import { rollCallTally } from './roll-call.js';

const optionalText = z.string().nullish();
const optionalList = <T extends z.ZodType>(schema: T) => z.array(schema).nullish();
const numeric = z
  .union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)])
  .transform(Number);
const sourceDocument = z.object({ link: z.string(), type: optionalText });
const sourceGroup = z.object({ title: optionalText, documents: optionalList(sourceDocument) });
export const sourceAnchor = z.object({ url: optionalText, text: optionalText });
const sourceSpeech = z.object({
  data: z.object({
    header: z.array(z.object({ label: z.string(), class: optionalText })),
    rows: z.array(z.array(z.unknown())),
  }),
});
export const sourceVote = z.object({
  result: optionalList(
    z.object({
      text: optionalText,
      code: optionalText,
      fraction: numeric.nullish(),
      infavor: z.boolean().nullish(),
    }),
  ),
  infavor: z.boolean().nullish(),
  text: optionalText,
});
const sourceStage = z.object({
  text: optionalText,
  date: optionalText,
  priority: numeric.nullish(),
  fsth: optionalList(sourceAnchor),
  reden: sourceSpeech.nullish(),
  documents: optionalList(sourceGroup),
});
const sourcePhase = z.object({
  id: numeric,
  name: optionalText,
  stages: optionalList(sourceStage),
  documents: optionalList(sourceGroup),
  vote: sourceVote.nullish(),
});
const sourceBubbles = z.object({
  data: z.object({ bubbles: optionalList(z.object({ label: z.string() })) }).nullish(),
});
export const historyEnvelope = z.object({
  pagetype: z.literal('geschichtsseite'),
  content: z.object({
    gp_code: z.string(),
    nr_gp_code: optionalText,
    ityp: z.string(),
    inr: numeric,
    doktyp: z.string(),
    zitation: z.string(),
    type: optionalText,
    title: optionalText,
    description: optionalText,
    deleted: z.boolean().nullish(),
    einlangen: optionalText,
    status: z
      .object({
        number: numeric.nullish(),
        description: optionalText,
        bgbllinks: optionalList(z.object({ title: optionalText, link: z.string() })),
      })
      .nullish(),
    shortinfo: z
      .object({
        titel: optionalText,
        teil1: optionalText,
        teil2: optionalText,
        stand: optionalText,
      })
      .nullish(),
    progress: optionalList(
      z.object({ id: numeric, name: optionalText, empty: z.boolean().nullish() }),
    ),
    phase: optionalList(sourcePhase),
    stages: optionalList(sourceStage),
    documents: optionalList(sourceGroup),
    reference: optionalList(
      z.object({
        text: optionalText,
        subject: optionalText,
        zitation: optionalText,
        url: optionalText,
        art: optionalText,
      }),
    ),
    names: optionalList(
      z.object({
        funktext: optionalText,
        frak_code: optionalText,
        ltext: optionalText,
        url: optionalText,
        name: z.string(),
      }),
    ),
    topics: sourceBubbles.nullish(),
    headwords: sourceBubbles.nullish(),
    eurovoc: sourceBubbles.nullish(),
    correspondence: optionalList(
      z.object({ date: optionalText, title: optionalText, url: optionalText }),
    ),
  }),
});

const chamber = z.enum(['NR', 'BR']).describe('Nationalrat or Bundesrat.');
const nullableText = z.string().nullable();
const nullableDate = z.iso.date().nullable();
const club = z
  .object({
    name: z.string().describe('Club short name or historical source label.'),
    code: nullableText.describe('Verified club letter, when known.'),
  })
  .describe('Parliamentary club.');
const link = z
  .object({
    label: z.string().describe('Safe link label.'),
    url: z.string().describe('Published link URL.'),
  })
  .describe('Published reference link.');
const protocol = z
  .object({
    rn: nullableText.describe('Randnummer anchor, when available.'),
    url: z.string().describe('Parliament protocol URL.'),
    label: nullableText.describe('Published RN label.'),
  })
  .describe('Stenographic protocol anchor.');
const document = z
  .object({
    title: nullableText.describe('Document group title.'),
    alternatives: z
      .array(
        z
          .object({
            format: z.enum(['HTML', 'PDF']).describe('Published document format.'),
            url: z.string().describe('Official-document URL.'),
            attribution: z
              .literal('Parlament Österreich, parliamentary free work')
              .describe('Source and reuse status of the document.'),
          })
          .describe('One published representation of the document.'),
      )
      .describe('Licensed HTML and PDF versions.'),
  })
  .describe('Group of published document alternatives.');
const stage = z
  .object({
    phase: z
      .number()
      .int()
      .nullable()
      .describe('Related phase ID. Null for stages published outside a phase.'),
    date: nullableDate.describe('Local date of the stage.'),
    text: nullableText.describe('Licensed procedural text.'),
    priority: z.number().int().nullable().describe('Source priority flag if supplied.'),
    kind: z
      .enum(['filing', 'transmission', 'answer', 'notice', 'proceeding'])
      .describe('Procedural classification of the stage.'),
    links: z
      .array(
        link
          .extend({
            kind: z
              .enum(['item', 'sitting', 'committee', 'person', 'document', 'other'])
              .describe('Type of linked record.'),
          })
          .describe('One typed link from the stage.'),
      )
      .describe('Links published within the stage.'),
    protocol: z.array(protocol).describe('Protocol anchors listed for the stage.'),
    documents: z.array(document).describe('Licensed document groups published at the stage.'),
    speaker_count: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Number of eligible speech turns when a stage lists speeches in outline mode.'),
    speeches: z
      .array(
        z
          .object({
            name: z.string().describe('Speaker’s published name.'),
            club: club.nullable().describe('Resolved club when published.'),
            club_letter: nullableText.describe(
              'Original club notation including any regional suffix.',
            ),
            pad: nullableText.describe('Speaker’s Parliament person ID.'),
            person_url: nullableText.describe('Speaker’s available Parliament person page.'),
            kind: nullableText.describe('Published German speech-kind label.'),
            protocol: z.array(protocol).describe('Stenographic anchors for the speech.'),
            video_url: nullableText.describe('Mediathek speech link.'),
          })
          .describe('One listed speech.'),
      )
      .optional()
      .describe('Speeches listed in the stage.'),
  })
  .describe('One ordered procedural stage.');
const itemIdentity = {
  id: z.string().describe('Canonical Parliament item ID.'),
  citation: z.string().describe('Official Parliament citation.'),
  chamber,
  period: nullableText.describe('Concurrent Nationalrat legislative period.'),
  type: z.string().describe('Friendly item family.'),
  subtype: z.string().describe('Source DOKTYP code.'),
  subtype_label: nullableText.describe('German subtype label.'),
};

const writtenAnswer = z
  .object({
    citation: z.string().describe('Written answer citation.'),
    date: nullableDate.describe('Date of the answering stage, null for a standalone reference.'),
    url: nullableText.describe('Answer reference URL when available.'),
  })
  .describe('Written answer metadata from the question history.');

const historySections = z.object({
  title: nullableText.describe('Licensed item title, when available.'),
  description: nullableText.describe('Licensed item description, when available.'),
  entry_date: nullableDate.describe('Austrian calendar filing date.'),
  deadline: nullableDate.describe('Written-question deadline from the filing stage.'),
  status: z
    .object({
      code: z.number().int().nullable().describe('Numeric source status.'),
      text: nullableText.describe('Licensed status description.'),
    })
    .nullable()
    .describe('Item status when published.'),
  short_information: z
    .object({
      title: nullableText.describe('Source short-information heading.'),
      part_one: nullableText.describe('First part of the source summary.'),
      part_two: nullableText.describe('Second part of the source summary.'),
      date: nullableDate.describe('Summary date.'),
    })
    .nullable()
    .describe('Published short information.'),
  phases: z
    .array(
      z
        .object({
          id: z.number().int().describe('Source phase ID shared by stages and votes.'),
          name: nullableText.describe('German phase label.'),
          empty: z.boolean().nullable().describe('Source phase availability flag.'),
          documents: z.array(document).describe('Document groups attached to this phase.'),
        })
        .describe('One procedural phase.'),
    )
    .describe('Phases in published order.'),
  stages: z.array(stage).describe('Procedural stages in published order, with phase association.'),
  documents: z.array(document).describe('Document groups attached to the item.'),
  gazette: z
    .array(
      z
        .object({
          citation: z.string().describe('Normalized Bundesgesetzblatt citation.'),
          url: z.string().describe('Official RIS publication link.'),
          document_number: z.string().describe('RIS Dokumentnummer.'),
        })
        .describe('One promulgated gazette reference.'),
    )
    .describe('Linked federal gazette publications.'),
  legal_references: z.array(link).describe('Other legal reference links.'),
  related_items: z
    .array(
      z
        .object({
          id: z.string().describe('Related item’s canonical ID.'),
          url: nullableText.describe('Related item URL when available.'),
          citation: nullableText.describe('Related item’s published citation.'),
          title: nullableText.describe('Licensed related title when available.'),
          source: z
            .object({
              attribution: z.string().describe('Rights holder and applicable terms.'),
              license_url: z.string().describe('URL of the applicable terms.'),
            })
            .optional()
            .describe('Separate attribution for related report metadata.'),
          relationships: z
            .array(z.string().describe('Source relationship label.'))
            .describe('All observed relationships to the related item.'),
        })
        .describe('One related parliamentary item.'),
    )
    .describe('Related items found across reference and history fields.'),
  people: z
    .array(
      z
        .object({
          name: z.string().describe('Person’s published name.'),
          role: nullableText.describe('Procedural role published for the item.'),
          pad: nullableText.describe('Parliament person ID.'),
          url: nullableText.describe('Available Parliament person page.'),
          club: club.nullable().describe('Published club affiliation.'),
          ministry: nullableText.describe('Published ministry or office.'),
        })
        .describe('One named person.'),
    )
    .describe('People and roles associated with the item.'),
  topics: z
    .array(z.string().describe('Exact THEMEN value.'))
    .describe('Published topic classifications.'),
  keywords: z
    .array(z.string().describe('Case-sensitive source keyword.'))
    .describe('Published keywords for licensed items.'),
  eurovoc: z
    .array(z.string().describe('Case-sensitive German EuroVoc term.'))
    .describe('Published EuroVoc classification for licensed items.'),
  press: z
    .array(
      z
        .object({
          title: nullableText.describe('Licensed published press heading.'),
          date: nullableDate.describe('Publication date.'),
          url: z.string().describe('Official Parliament press link.'),
        })
        .describe('One press reference.'),
    )
    .describe('Parliament press references cited by the item.'),
  votes: z
    .array(
      z
        .object({
          phase: z.number().int().nullable().describe('Phase ID, when applicable.'),
          chamber,
          date: nullableDate.describe(
            'Austrian calendar date of the voting stage, when published.',
          ),
          reading: z.number().int().nullable().describe('Explicitly identified reading number.'),
          decision: nullableText.describe('Published procedural decision description.'),
          outcome: nullableText.describe('Published outcome token, when identified.'),
          text: nullableText.describe('Published club positions or other wording for this vote.'),
          roll_call: rollCallTally.optional(),
          clubs: z
            .array(
              club
                .extend({
                  seats: z
                    .number()
                    .int()
                    .nullable()
                    .describe('Seat count when established for this vote and chamber.'),
                  in_favor: z.boolean().nullable().describe('Published position on the decision.'),
                })
                .describe('One club’s reported vote.'),
            )
            .describe('Reported club votes.'),
        })
        .describe('One reading or decision vote.'),
    )
    .describe('Votes identified in procedural stages.'),
  answer: writtenAnswer
    .nullable()
    .describe('First recorded written answer, or null. Oral replies appear only in stages.'),
  answers: z
    .array(writtenAnswer)
    .describe('Distinct written answers in stage order, followed by reference-only answers.'),
});

const detailSchema = z.object({ ...itemIdentity, ...historySections.shape });

/** Public selector for history payload fields. Identity is always included. */
export const itemHistoryField = historySections.keyof().describe('One optional history field.');

export const itemHistoryOutput = z.object({
  ...detailSchema.partial().shape,
  citation: nullableText.optional().describe('Official item citation, if established or supplied.'),
  found: z.boolean().describe('Whether a licensed history is present.'),
  reason: z
    .enum(['not_found', 'delisted', 'reference_only', 'unsupported_family'])
    .optional()
    .describe('Outcome when a history is unavailable.'),
  url: nullableText.describe('Official Parliament item page when available.'),
  family: z
    .string()
    .optional()
    .describe('Parliament path family or out-of-scope subtype code when outside item coverage.'),
  source: z
    .object({
      url: z.string().describe('Page supplying the source record.'),
      attribution: z.string().describe('Rights holder and applicable license.'),
      license_url: z.string().optional().describe('URL of the applicable terms.'),
      changes: z.string().describe('How published data was transformed.'),
    })
    .optional()
    .describe('Attribution for the returned history or reference.'),
});

export type History = z.infer<typeof historyEnvelope>['content'];
export type ItemDetail = z.infer<typeof detailSchema>;
export type ItemStage = ItemDetail['stages'][number];
export type RawStage = z.infer<typeof sourceStage>;
