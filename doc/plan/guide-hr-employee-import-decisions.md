# Guide for HR — answering the employee import questions

Status: written 2026-11-21. Context: [`runbook-hrm-employee-import.md`](./runbook-hrm-employee-import.md).

We are moving every employee from InteliQo into the new system (Ahanex). The computer works out almost everyone by itself. For about **250 people** and **117 possible re-hires** it cannot be sure, and a wrong guess would put a wrong history on a real person's file. So it stops and asks HR. This guide says what to answer.

Nobody is changed by your answers in InteliQo. Your answers only tell the import what the history should be. People you do not answer are simply **not imported yet** (they can be added later); everyone else still loads.

## The files (in `database/ops/hr-import/private/`)
These contain personal data. Keep them inside that folder; they are never committed to git.

| You get | What you fill in and save as |
| --- | --- |
| `blocking.csv` — people the import cannot place | `chain-decisions.csv` |
| `rehire-decisions.template.csv` — possible re-hires | `rehire-decisions.csv` (the same file with the `decision` column filled in) |
| a person with no designation (we tell you who); pick from `designations-list.csv` | `placement-overrides.csv` |

Open the files in Excel or any spreadsheet and **save as CSV**. Two cautions: type dates as `2024-03-31` (year-month-day) and format those columns as **Text** first, or Excel will turn them into `31/03/2024`, which the import rejects; and do not rename or reorder the column headings.

---

## 1. `chain-decisions.csv` — the history of Emp Nos for one person

Every person has one **Emp ID** for life and an **Emp No** for each period of employment (a "term"): training, each contract, permanent, and so on. InteliQo only keeps the *current* number in one place, so older numbers have to be rebuilt from contracts and daily records, and for some people those disagree. For each person in `blocking.csv` you write the true list of their numbers, one row per number.

**Columns**

| Column | What to write |
| --- | --- |
| `em_id` | the person's Emp ID, as in `blocking.csv` |
| `seq` | 1 for their first number, 2 for the next, and so on |
| `em_no` | the Emp No for that term |
| `stage` | one of: `Apprentice - NATS`, `Trainee`, `Contract`, `Permanent`, `Post-retirement contract` |
| `term_start` | first day of that number, `YYYY-MM-DD` |
| `term_end` | last day of that number, `YYYY-MM-DD`; **leave empty only on the last row** (a contract that is still running or a permanent person) |

**Rules**
- Include **every** number the person held, and always the person's current number (`current_em_no` in `blocking.csv`) as the last row.
- Terms must follow one another with no overlap: each `term_end` must be before the next `term_start`.
- Probation does not get its own number. A probation period belongs to the term it happens in.
- Do not type a number that belongs to someone else.
- **Do not drop an old number that has punch records.** `number-risk.csv` marks these with `has_punches = yes`. The punching machines and RFID cards still use the number; if it is left out of the chain it stays in the number map but is tied to no term, so its old attendance cannot be matched to the person. Keep it in the chain unless you are sure it is wrong.
- A number that is **another person's current number** (`class = claimed_by_other` in `number-risk.csv`) belongs to that other person. Leave it out of this person's chain unless you know it was really theirs first.

**What each reason in `blocking.csv` means, and what to do**

| Reason | Meaning | What to do |
| --- | --- | --- |
| `overlap_over_31_days` | two numbers are valid at the same time for more than a month | decide the true dates of each number |
| `gap_over_365_days` | more than a year with no number between two terms | confirm the dates. A gap over a year usually means a break in service: if the person really left and came back, say so under *re-hires* below, not here |
| `term_empty` | two numbers share the same start date, so one of them has no days | give each number its real dates, or drop the one that was only a data entry |
| `end_before_last_term` | the person's leaving date is before their last number began | give the correct dates |
| `status_active_but_resigned` | InteliQo says "active" but also holds a resignation date | answer with the chain. The import then treats the person as **having left** on the resignation date. If the person has actually not left, correct it in InteliQo (remove the resignation) instead; we pick the fix up at the next extract |
| `duplicate_em_no_across_people` | the same Emp No appears for **two different people** | decide who the number really belongs to. In the *other* person's chain, leave that number out. Both people appear in `blocking.csv`; answer both |

**Example** — a person hired as a contract employee, renewed once, then made permanent:

```
em_id,seq,em_no,stage,term_start,term_end
2345,1,2345,Contract,2019-04-01,2020-03-31
2345,2,8891,Contract,2020-04-01,2021-03-31
2345,3,9120,Permanent,2021-04-01,
```

---

## 2. `rehire-decisions.csv` — is this the same person?

The template lists groups of people with the same name and date of birth but **different Emp IDs**. Either they are one person who left and came back (a re-hire), or two different people.

For each row, fill the `decision` column with exactly one of:
- `same person` — they are one person. The import creates **one** person record with **two** employments, each with its own Emp ID, as per policy (a re-hire gets a new Emp ID).
- `different people` — two people who happen to share a name and birth date. They stay separate.

Rules:
- Give **every row of a group the same answer**. A group is only merged when all its rows say `same person`; a mixed or empty answer keeps them separate (the safe choice).
- Two employments of one person must not overlap in time. If the dates overlap, the import refuses the merge and tells us; check that case again.
- A wrong merge is hard to undo. If you are unsure, write `different people`, or leave it empty: merging can be done later in the application.

Do not change the `group`, `em_id` or `em_no` columns.

---

## 3. `placement-overrides.csv` — a person with no designation

A few people have no designation in InteliQo, and the new system needs one. We will tell you who. Write one row each:

```
em_id,designation_id
1240,77
```

`designation_id` is the designation's number in the new system. Pick it from `designations-list.csv` (same `private/` folder; columns `designation_id, organization, code, name`). The same name can exist under several organizations, so use the row for **the person's own organization** (shown in `blocking.csv` / the extract), not just the first match.

---

## What happens next
1. You return the files to IT.
2. IT re-runs the extract. The people you answered move from "blocked" to "ready"; the rest stay unimported, and nobody is guessed.
3. IT loads a test group of 5, then 200, then everyone, and you spot-check ten people against InteliQo before go-live.
4. At go-live the extract is run again from the live production InteliQo. Your answers stay valid for the same Emp IDs; if anyone joined or changed after the copy we used for testing, they may appear as new questions.

Questions: ask IT before guessing. A "don't know" is a good answer; leave the row empty.
