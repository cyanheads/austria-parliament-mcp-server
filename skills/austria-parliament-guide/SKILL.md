---
name: austria-parliament-guide
description: Use atparl_* to trace Austrian legislation and replies to written questions, check the parliamentary calendar, identify committee members on a given date and locate quotations in Nationalrat or Bundesrat proceedings.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.5"
---

## Scope

Use Austrian Parliament records to establish what was introduced, debated, voted on, or published in the parliamentary record. Use the linked RIS publication to establish what was promulgated. For the text in force on a particular date, consult the applicable consolidated RIS text.

## Identifiers

- A Nationalrat `d.B.` number can identify a bill, treaty or committee report. Establish the legislative period before lookup. `ErläutRV 2238 BlgNR 27. GP` carries its own period. A prefix alone cannot establish the type. Use `atparl_search_items` to narrow an incomplete citation by type and period, then carry the canonical ID into `atparl_get_item`. Cite the published form.
- `III-100 d.B.` identifies a Nationalrat report and needs the legislative period. `III-928-BR/2026 d.B.` identifies a Bundesrat report and includes its year. Follow a committee report's published reference to identify the underlying report.
- Use `atparl_list_reference` topic `committees` for the full committee code, such as `/ausschuss/XXVIII/A-VF/1/00938`. Preserve every segment. Use the `pad` from `atparl_search_members` to follow a person across roles.
- For a First Republic Bundesrat sitting, preserve the `BR1RP` URL from `atparl_search_sittings`. A Bundesrat number alone addresses the postwar series.

## Gates

- Before reporting an item or sitting absent, check the effective period and date filters, any coverage notice, and candidate pagination. Follow `next_page` even if the visible page is empty and the response reports withheld records. On `atparl_get_sitting`, check `withheld` and `withheld_reason` before treating missing documents or protocol links as unpublished.
- For votes, use the item's history and verify both chamber and reading or decision before attributing a club position. Read split-vote descriptions before assigning positions. A roll-call tally counts individual ballots. Attribute positions to a club only when Parliament names that club. Leave unattributed positions and missing seat counts unknown.
- Treat `question.outcome` in item search as an index marker. An expired deadline may still be marked `open`, and an urgent question can have a written reply. Check the history before reporting a missed deadline or counting replies. A closed status alone cannot establish an answer or its publication date.
- Attribute each result under its own source terms. Report and treaty metadata and the speech index carry Parliament’s website terms. Follow only eligible document links for text.
- For an `unsupported_family` item, use the canonical URL in the result as a reference. For committee agendas outside the document reader's scope, use the link from `atparl_list_reference`.

## Workflows

- **From a bill to a law.** Read the matching item with `atparl_get_item` and follow related items by their published relationship. Use the gazette citation, RIS URL, and RIS document number from the history to locate the promulgated text. Use the parliamentary citation when citing the bill or its proceedings.
- **Treaties and citizens’ initiatives.** Search treaties explicitly or follow a linked record such as `XXVII/I/960` from a resolution. Check both chambers’ decisions before citing the gazette. For an initiative such as `13/BI` in period 28, follow its public documents separately from any statements.
- **Verify replies.** Read named roles, filing deadline, `stages` and `answers` in `atparl_get_item`. The singular `answer` gives only the first written reply. `XXVIII/J/394` has two, `405/AB` and `410/AB`. A `Mündliche Beantwortung` stage documents an oral reply. A written reply recorded only by reference has no known date.
- **Plan around a sitting.** Use `atparl_search_schedule` with inclusive Vienna dates. It starts today by default, so give a start date for a past window. Distinguish an explicit reservation from an unknown time. Verify what actually happened in `atparl_search_sittings` and `atparl_get_sitting`.
- **From a debate to a quotation.** Select the debate-and-part ID from `atparl_get_sitting`, or request full speaker turns for an item stage. A joint TOP (*Tagesordnungspunkt*) range shares one debate. For a member’s older speeches, use the relevant period with `include_speeches` in `atparl_get_member`.
- **Locate the passage.** Follow the speech link or open the full HTML protocol with `atparl_get_document`. Use `outline_contains` to search labels for the speaker and follow `outline_next_page`. A label search can miss unnamed turns. Remove outline options before reading a section ID or a published RN, `#RU_`, `#R_`, `#TOP_`, `#TEXTOBJ_` or `#Seite_` anchor. `next_section` follows the document, including sections outside the filter. Inspect PDF-only material at the supplied link.
- **Historical members.** To establish who held a seat on a date, use `sitting_on` with the chamber and any affiliation filters. Parliament’s `active` flag can remain true after a member leaves the chamber. If two periods share a boundary date, supply the period relevant to the question. To trace a person across periods, use an all-period name search and check dates and affiliation on the same returned mandate. Resolve affiliation labels with `atparl_list_reference`. A Bundesrat search scoped to a Nationalrat period selects overlapping mandates, and the returned mandates can retain the Bundesrat era label.
- **Who served on a committee?** Match its full code to the committee reference for the period, including dissolved Bundesrat committees. In `atparl_search_members`, use `committee` with `sitting_on` for the day a bill arrived. Confirm the role and mandate both cover that day. Without a date, an active committee lists open roles, a dissolved one lists qualifying tenures and an ended concurrent Nationalrat period scopes Bundesrat service to overlapping terms. Check notices for gaps. `include_committees` on `atparl_get_member` returns the person’s recorded roles since the XX. GP independently of speech filters.
- **Find search vocabulary.** Use `atparl_list_reference` topics `topics`, `keywords` and `eurovoc`. Keep the vocabularies separate, for example `Umweltschutz` as a keyword and `Umwelt` as a EuroVoc term. A listed term may have no hits in the selected period. Check item club coverage before inferring anything from a missing tag. Use procedural filters for written questions because title searches omit them.
- **Trace a report.** Select the report family in `atparl_search_items`, or follow the report citation or canonical ID from a committee report's item history. Cite the factual metadata under its stated source terms and use the official record for the full report and its attachments.
