# Phase Roadmap

Outline only — each phase needs approved requirements and acceptance criteria before it starts
(concept §3.2: *"The module list is a roadmap, not a commitment to deliver every module in Phase 1."*).
The active plan is [`phase-1-platform-foundation.md`](./phase-1-platform-foundation.md).

## Phase 1 — Foundation release (active)

Platform core (organization/campus/location, departments, designations, users, roles & permissions,
workflow & approvals, notifications, audit logs) · HR lifecycle · task management · document management ·
initial reporting. Milestones M0–M10.

## Phase 2 — Operations

All modules below plug into the Phase 1 engines (task, document, approval, notification, audit).

| Module | Builds on | Notes |
| --- | --- | --- |
| Asset management | master data, documents, vendor | tagging, transfer, condemnation, audit, CAPEX/OPEX, utilization, depreciation; GRN information from the HIMS store module (read-only) |
| Ticket management | tasks, workflow | tickets create/link tasks; SLA from the task engine |
| Centralized requests | workflow, tasks | purchase/service/facility requests with approval routes |
| Maintenance & preventive maintenance/inspection | assets, tasks, scheduler | recurring PM schedules generate tasks idempotently |
| Incident management | tasks, workflow, documents | severity, investigation, corrective actions as tasks |
| Quality management & indicators | KPI model, documents | indicators with defined formula + evidence |
| Audit & assessment | tasks, documents | findings → corrective-action tasks |
| Meeting scheduler & minutes | tasks, documents | minutes create action-item tasks |
| Building, room & hostel management | org hierarchy (M2) | occupancy, allocation, housekeeping hooks |

## Phase 3 — Campus services

Vehicle management · porter management · feedback management · customer-service management · diet
management · expanded training & development · licence/compliance tracking · student & academic-record
integrations where required.

## Phase 4 — Intelligence

MIS & automated reports · KPI analytics · ROI analysis · AI-assisted summaries and explanations (decision
support only) · trend analysis · predictive maintenance / workforce analytics **where data quality supports them**.

## BIS track (Business Intelligence System, concept §18)

Parallel to the phases above; **production extraction starts only after Phase 1 M1 is complete**.
Architecture and rules: [`../architecture/bis-architecture.md`](../architecture/bis-architecture.md).

| Step | Deliverable |
| --- | --- |
| BIS-1 | Oracle source discovery: data dictionary, approved views, key fields, row volumes, data ownership |
| BIS-2 | Metric definitions signed off by Pharmacy, Finance and IT (see `open-questions.md` B1–B8) |
| BIS-3 | Historical backfill proof of concept — one subject area, repeatable batches, source-to-target reconciliation |
| BIS-4 | Daily extraction pipeline — incremental watermarks, idempotency, retries, monitoring, failure alerts |
| BIS-5 | MySQL analytics model — staging, facts/dimensions, summaries, retention |
| BIS-6 | Role-protected BIS dashboards — daily pharmacy sales, request-to-bill conversion, item/margin, purchase |
| BIS-7 | Load and user-acceptance testing — source impact, accuracy, refresh timeliness, access controls |

Initial subject areas: pharmacy sales · doctor requests to pharmacy · pharmacy margin · purchase ·
historical analysis · data quality & reconciliation.
