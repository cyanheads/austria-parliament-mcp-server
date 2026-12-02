---
name: austria-parliament-guide
description: Use atparl_* to trace Austrian bills to promulgation, verify club votes or written answers, find historical mandates, and locate quotations in Nationalrat or Bundesrat proceedings.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.0"
---

## Scope

Use Austrian Parliament records to establish what was introduced, debated, voted on, or published in the parliamentary record. Use the linked RIS publication to establish what was promulgated. For the text in force on a particular date, consult the applicable consolidated RIS text.

## Identifiers

- `d.B.` can label a government bill or a committee report. When the user describes the measure without a complete citation, use the period and type to narrow `atparl_search_items` and carry the matching record's canonical ID. For a complete Nationalrat citation, establish the legislative period before looking it up.
- For a First Republic Bundesrat sitting, preserve the `BR1RP` URL from `atparl_search_sittings`. A Bundesrat number alone addresses the postwar series.

## Gates

- Before reporting an item or sitting absent, check the effective period and date filters, any coverage notice, and candidate pagination. Follow `next_page` even if the visible page is empty and the response reports withheld records.
- For votes, use the item's history and verify both chamber and reading or decision before attributing a club position. Use the published stage text to distinguish a Bundesrat decision on an objection from a Nationalrat reading. Leave unattributed positions and missing seat counts unknown.
- For a written question, use the history's named procedural roles to identify the asker and addressee. Require an explicit answer reference in that history before reporting an answer as recorded. A closed status alone establishes neither an answer nor its publication date.

## Workflows

- **From a bill to a law.** Read the matching item with `atparl_get_item` and follow related items by their published relationship. Use the gazette citation, RIS URL, and RIS document number from the history to locate the promulgated text. Use the parliamentary citation when citing the bill or its proceedings.
- **From a debate to a quotation.** Open the sitting and select the debate by the outline's debate-and-part ID. A joint TOP (*Tagesordnungspunkt*) range groups discussion of several agenda items, so the speaker list describes the whole debate. Read the speaker's protocol link when present. Otherwise, open the complete HTML protocol with `atparl_get_document` and inspect its outline when returned. Use a returned RN (*Randnummer*) anchor or section to pinpoint the passage. A PDF-only result identifies a published protocol and supplies a source link for separate inspection.
- **Historical members.** Resolve club and electoral-party labels for the requested chamber and period with `atparl_list_reference`. Check dates and affiliation on the same mandate in the member result. A Bundesrat search scoped to a Nationalrat period selects overlapping mandates, and the returned mandates can retain the Bundesrat era label.
- **Find search vocabulary.** Start with a known item or a narrow title search, then copy exact German keywords or EuroVoc terms from a matching result. For written questions, start with a citation or procedural filters such as date or person. A mixed title search omits written questions.
