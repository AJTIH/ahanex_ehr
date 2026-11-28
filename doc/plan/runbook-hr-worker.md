# Runbook — the HR worker

Status: **written 2026-11-22, not yet rehearsed.** Design: [`design-hr-automation.md`](./design-hr-automation.md). Plan: [`plan-hr-automation-worker.md`](./plan-hr-automation-worker.md).

## What it does
The HR worker is a small separate program that wakes up every minute. Once a day, when the hospital clock (India time) reaches the **worker time** (default 00:30), it does up to three jobs for every active campus:

1. **Scheduled renewals** — a renewal or conversion that HR *approved earlier* and scheduled for a start date is carried out on that date.
2. **Probation auto-confirm** — a probation that ended and was not extended or ended by HR is confirmed automatically after the configured number of days.
3. **Trainee / NATS auto-close** — a Trainee or NATS term that has passed its end date is closed (reason: completed). A Trainee / NATS term with no end date is only counted, never closed.

### Second task: approval reminders (since migration 0057, approval slice AW4)
Every 30 minutes (at :00 and :30, India time) it also sends **due approval reminders and escalations** for every campus — the same job as
the **Send reminders now** button on Settings → Workflow → Reminders & escalation (owner decision OQ7). It looks at approvals past their
due time, sends the next reminder when one is due (rules on that screen; without a rule one reminder when overdue) and, when a rule says so,
**one** escalation that only tells someone. Each run is a row in `job_runs` (job `approval-reminders`, `run_key` `slot:HH:MM`); a half hour
that already ran is skipped; while someone presses the button the worker skips that slot (a named lock), and pressing the button while the
worker runs is refused with a message. Running twice never sends the same reminder twice (each reminder is stored once). It needs migration
**0057** applied; before that, leave the worker on a build without AW4.

## What it never does
- It never renews a contract that nobody approved. A scheduled renewal exists only because an HR user approved it.
- It never closes a **Contract**. Only Trainee and NATS terms close by themselves.
- It never guesses: anything it cannot do safely is marked FAILED and left for HR.
- It never touches the hospital EHR (Oracle) and never deletes anything.
- It never approves, rejects or skips an approval, and never changes who approves: reminders and escalations only notify.

## What decides what it does
All three jobs are **OFF by default**. HR policy settings (Settings → HRM settings → Policy settings) hold three switches and two numbers:

| Setting | Meaning |
| --- | --- |
| Auto renew | Run approved scheduled renewals |
| Probation auto-confirm | Confirm ended probations automatically |
| Auto-close Trainee / NATS | Close expired Trainee / NATS terms |
| Probation auto-confirm days | How many days after the probation ends before it is confirmed |
| Worker time | The time of day (HH:MM, India time) the daily run starts |

A changed worker time (or switch) is picked up **without restarting** the worker: every minute it reads the settings again (they are cached for 5 seconds only).

## Before you start it
Never start it against the real database until migrations **0046 and 0047** are applied and HR has decided which switches to turn on. With every switch OFF the run does nothing, but it still records a run for the day.

## Starting it
```
npm run hr:worker
```
It needs the same `.env` as the web app (database settings; for approval e-mail copies also the SMTP settings and `APP_URL` - copies are off unless `approval.email_enabled` is '1'). It prints a start line and keeps running; leave the window open or run it as a service. After deploying a build with approval reminders (AW4, migration 0057), **restart** it so the second task starts.

## Keeping it running
For production run it as a background service that restarts after a reboot or a crash, for example a Windows service (NSSM) or pm2 — the same way the BIS worker (`npm run bis:worker`) is run. The command to run is `npm run hr:worker` from the project folder.

## Rules to remember
1. **Only one copy may run.** A second copy prints `Another HR worker is already running - exiting.` and stops with exit code 1. This is protection, not a fault. The lock name is per MySQL **server**, not per database, so a test worker and the real worker on the same MySQL server block each other. If you use a service manager with auto-restart, give it a restart delay (for example 30 seconds) so a refused second copy does not loop.
2. **If the worker is down it catches up.** When it comes back it runs a missed day once, at once (once the configured worker time has passed that day), and does not repeat days that already ran.
3. **A day whose run crashed is NOT repeated that day.** The next day's run catches up. A scheduled renewal that is then more than 30 days past its start date is marked FAILED ("not run in time") and HR issues the next term by hand on the Renewals page (**Approve and issue next term**).
4. **Every automatic action is in the audit trail**, with the actor shown as System.

## Log lines
Every line starts with a UTC time stamp, for example `[2026-11-22T00:30:01.123Z] ...`.

| Line | Meaning |
| --- | --- |
| `HR worker started (...)` | Process is up; shows the newest day already run |
| `Marked N interrupted run(s) as failed.` | The previous worker stopped in the middle of a run; that day is not repeated |
| `Daily HR run due (worker time HH:MM) - starting.` | Today's run begins |
| `Daily HR run finished: OK. {...}` | Done. Status OK, PARTIAL (some rows failed, see the counts) or FAILED (the run aborted) |
| `Today's run was already taken by another process - skipping.` | Today already has a run; nothing to do |
| `Tick error: ...` | One minute failed (for example the database was unreachable). The worker keeps running and tries again next minute |
| `Lost the HR worker lock - stopping.` | The worker's lock connection to MySQL was lost, so another copy could start. It finishes a running job, then exits with code 1; the service manager restarts it |
| `Heartbeat error: ...` | The heartbeat could not be written this minute; the worker carries on |
| `Unhandled rejection: ...` / `Uncaught exception: ...` | An unexpected program error. It is logged, then the worker stops in an orderly way with exit code 1 and the service manager restarts it |
| `SIGINT received - stopping.` / `SIGTERM received - stopping.` | Clean shutdown requested (Ctrl+C or service stop), then `HR worker stopped.` |
| `Marked N interrupted approval-reminders run(s) as failed.` | A reminder run was cut off by the previous stop; the next half hour carries on |
| `Approval reminders run finished: OK. {...}` | A 30-minute reminder run is done: `reminders`, `escalations`, `escalationsWithoutTarget` (nobody to tell), `nothingDue`, `failed` |
| `Approval reminders: this half hour already ran - skipping.` | The slot already has a run (a restart inside the half hour) |
| `Approval reminders: another run (Send reminders now) is busy - skipping this slot.` | Someone pressed the button at that moment; the next slot runs normally |
| `Approval reminders error: ...` | That run failed (for example the database was unreachable); the next half hour tries again |

The finish counts: `renewalsDone`, `renewalsFailed`, `renewalsCancelled`, `confirmed`, `closed`, `skippedNoEnd`.

## Is it alive?
The worker writes the time of its last minute, every minute, even while a long run is in progress, to the setting `hr_worker_heartbeat_at` (table `app_settings`). If it is more than a few minutes old the worker is not running. The Policy settings page shows this as **HR worker: running / not running**, with the counts of the last run. Past runs and their results are in table `job_runs` (job `hr-daily`; the reminder runs are job `approval-reminders`, also listed with their counts on Settings → Workflow → Reminders & escalation, which shows the worker as running / not running from the same heartbeat).

## Stopping it
Press Ctrl+C in its window, or stop the service. It finishes a run in progress, releases its lock and exits. If the worker exits with code 1 (lost lock or unexpected error), the service manager should restart it, with a delay. Do not kill the process while a run is going unless you must; if you do, the next start marks that run FAILED and the day is not repeated (rule 3).
