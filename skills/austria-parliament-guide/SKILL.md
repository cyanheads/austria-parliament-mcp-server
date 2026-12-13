---
name: austria-parliament-guide
description: Use atparl_* to trace Austrian bills to promulgation, verify club votes or written answers, find historical mandates, and locate quotations in Nationalrat or Bundesrat proceedings.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.4"
---

## Scope

Use Austrian Parliament records to establish what was introduced, debated, voted on, or published in the parliamentary record. Use the linked RIS publication to establish what was promulgated. For the text in force on a particular date, consult the applicable consolidated RIS text.

## Identifiers

- `d.B.` can label a government bill or a committee report. When the user describes the measure without a complete citation, use the period and type to narrow `atparl_search_items` and carry the matching record's canonical ID. For a complete Nationalrat citation, establish the legislative period before looking it up.
- `III-100 d.B.` identifies a Nationalrat report and needs the legislative period. `III-928-BR/2026 d.B.` identifies a Bundesrat report and includes its year. Follow a committee report's published reference to identify the underlying report.
- For a First Republic Bundesrat sitting, preserve the `BR1RP` URL from `atparl_search_sittings`. A Bundesrat number alone addresses the postwar series.

## Gates

- Before reporting an item or sitting absent, check the effective period and date filters, any coverage notice, and candidate pagination. Follow `next_page` even if the visible page is empty and the response reports withheld records. On `atparl_get_sitting`, check `withheld` and `withheld_reason` before treating missing documents or protocol links as unpublished.
- For votes, use the item's history and verify both chamber and reading or decision before attributing a club position. Read split-vote descriptions before assigning positions. A roll-call tally counts individual ballots. Attribute positions to a club only when Parliament names that club. Leave unattributed positions and missing seat counts unknown.
- For a written question, use the history's named procedural roles to identify the asker and addressee. Require an explicit answer reference in that history before reporting an answer as recorded. A closed status alone establishes neither an answer nor its publication date.
- For an `unsupported_family` item, use the canonical URL in the result as a reference. For committee agendas outside the document reader's scope, use the link from `atparl_list_reference`.

## Workflows

- **From a bill to a law.** Read the matching item with `atparl_get_item` and follow related items by their published relationship. Use the gazette citation, RIS URL, and RIS document number from the history to locate the promulgated text. Use the parliamentary citation when citing the bill or its proceedings.
- **From a debate to a quotation.** Open the sitting and select the debate by the outline's debate-and-part ID, or request full speaker turns in the item history when starting from a stage. To read one member's speeches from an older legislative period without paging through newer periods, pass `period` with `include_speeches: true` on `atparl_get_member`. A joint TOP (*Tagesordnungspunkt*) range groups discussion of several agenda items, so the sitting's speaker list describes the whole debate. Read the speaker's protocol link when present. Otherwise, open the complete HTML protocol with `atparl_get_document` and inspect its outline when returned. Use a returned RN (*Randnummer*) anchor, pre-XXVIII speech anchor (`#RU_…`/`#R_…`, `ru-…`), stage protocol anchor (`#TEXTOBJ_…`, `#Seite_….html`, `textobj-…`, `seite-…`), or section ID to pinpoint the passage. A PDF-only result identifies a published protocol and supplies a source link for separate inspection.
- **Historical members.** To establish who held a seat on a date, use `sitting_on` with the chamber and any affiliation filters. Parliament’s `active` flag can remain true after a member leaves the chamber. If two periods share a boundary date, supply the period relevant to the question. To trace a person across periods, use an all-period name search and check dates and affiliation on the same returned mandate. Resolve affiliation labels with `atparl_list_reference`. A Bundesrat search scoped to a Nationalrat period selects overlapping mandates, and the returned mandates can retain the Bundesrat era label.
- **Find search vocabulary.** Start with a known item or a narrow title search, then copy exact German keywords or EuroVoc terms from a matching result. For club filters, use the item vocabulary for the selected chamber and period. Check coverage before inferring anything about a missing item tag. For written questions, start with a citation or procedural filters such as date or person. A mixed title search omits written questions.
- **Trace a report.** Select the report family in `atparl_search_items`, or follow the report citation or canonical ID from a committee report's item history. Cite the factual metadata under its stated source terms and use the official record for the full report and its attachments.
