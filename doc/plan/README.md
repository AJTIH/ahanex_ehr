# Plans

Source of truth for scope: [`../Project_doc/Centralized_Hospital_Management_Platform_Initial_Concept_v0.2_BIS.docx`](../Project_doc/)
(the *concept document*, v0.2 with the BIS addition). It is a **concept for discussion, not an approved
specification** — detailed workflows, legal rules, schemas and acceptance criteria need validation
before they are encoded. Anything undecided is tracked in [`open-questions.md`](./open-questions.md).

| File | Purpose | Status |
| --- | --- | --- |
| [`phase-1-platform-foundation.md`](./phase-1-platform-foundation.md) | **Active plan**: platform core → tasks → documents → HR lifecycle → initial reporting, as milestones with checklists | **Active** |
| [`phase-roadmap.md`](./phase-roadmap.md) | Phase 2–4 module roadmap and the BIS track (outline only) | Outline |
| [`open-questions.md`](./open-questions.md) | Decisions the business must make before detailed design (concept §15, §18.7, §18.8) | Living |
| [`domain-notes-hospital.md`](./domain-notes-hospital.md) | Domain facts distilled from the concept: lifecycle, task/KPI/document/workflow models | Reference |

## Workflow

1. The user writes or approves **one plan file per phase** before it starts.
2. An agent reads the active phase file, builds **only what it lists**, and ticks the checklist when done.
3. A business rule that is *assumed* rather than confirmed goes into `open-questions.md` — never silently
   encoded.
4. Each milestone ends with the Definition of Done ([`../development/definition-of-done.md`](../development/definition-of-done.md)).
