# Runbook — the payroll worker

Status: **written 2026-11-26, not yet rehearsed.** Design: [`design-hr-payroll-generation.md`](./design-hr-payroll-generation.md) (sections 4.3 and 9).
Plan: [`plan-hr-payroll-generation-slice1.md`](./plan-hr-payroll-generation-slice1.md) (Task 7). Needs migration **0084** applied.

## What it does
**Start run** on HRM → Payroll → Payroll generation only freezes the month (the period becomes **Locked**) and puts the calculation in a queue
(`job_state = QUEUED`). The payroll worker is a small separate program that does the calculation:

- Every **10 seconds** it looks for a Locked period whose job is QUEUED or RUNNING (oldest first).
- It calculates **100 employees at a time** (one chunk) and stores them in one short transaction, then the next 100, until none are left. The screen
  shows "Calculating n of N" from `employees_done` / `employees_total`. 4,000 employees are 40 chunks.
- When every employee is stored the job is **DONE** and HR can review the run.

Every chunk is calculated **as at the lock time** (`payroll_periods.started_at`), also a chunk resumed hours later after a restart. Device punches
that reach the system after the lock (`attendance_punches.received_at` later than `started_at`) are left out, so they never change the locked month;
they count after a Cancel and a new run. Known limit: a punch received earlier but matched to the employee later (an unmatched code fixed after the lock)
keeps its first `received_at` and is therefore counted.

Without the worker running, a started run stays at "Calculating 0 of N" for ever. Nothing is lost: it starts as soon as the worker is started.

## What it never does
- It never starts a run by itself, never unlocks or finalises a month and never changes attendance, leave, roster or wages.
- It never calculates an employee twice: a restarted run carries on after the last stored employee, and a line that is already stored is skipped.
- It never writes an amount into the audit trail or the error message.
- It never touches the hospital EHR (Oracle).

## Starting it
```
npm run payroll:worker
```
It needs the same `.env` as the web app (database settings). It prints a start line and keeps running; leave the window open or run it as a service.

## Keeping it running
Run it as a background service that restarts after a reboot or a crash, the same way as the HR worker (`npm run hr:worker`, see
[`runbook-hr-worker.md`](./runbook-hr-worker.md)): a Windows service (NSSM) or pm2, command `npm run payroll:worker` from the project folder, with a
restart delay (for example 30 seconds).

## Rules to remember
1. **Only one copy may run.** A second copy prints `Another payroll worker is already running - exiting.` and stops with exit code 1 (MySQL lock
   `chams_payroll_worker`; per MySQL **server**, so a test worker and the real one on the same server block each other).
2. **A restart resumes.** On start the worker puts a run that was RUNNING when the last process died back to QUEUED, and continues after the
   last stored employee (`Put N interrupted payroll run(s) back in the queue.`).
3. **Cancel while calculating.** HR's Cancel on a run that is calculating only asks the job to stop. At the next chunk (within seconds) the
   worker deletes the run (its lines, then the period) and the month is Open again. The cancel itself (who, why) stays in `payroll_period_events`.
   A run that is queued, done or failed is removed by Cancel at once. If a chunk fails at the moment HR cancels, the cancel wins: the run is
   removed at the next step, it is not left FAILED.
4. **One bad run never blocks the others.** A run whose employees cannot even be counted or listed is marked FAILED and the worker goes on with the
   next queued run. A FAILED run is never picked up again by itself.

## How to see the state
- On the screen: Payroll generation shows the state of the organization and month.
- In the database, table `payroll_periods` (one row per organization and month while Locked or Finalised):

```sql
SELECT id, organization_id, period_month, status, job_state, employees_done, employees_total, job_error, cancel_requested, updated_at
  FROM payroll_periods ORDER BY id DESC LIMIT 20;
```

`job_state`: QUEUED (waiting for the worker), RUNNING (calculating), DONE (ready for review), FAILED (stopped, see below).

## Is it alive?
Every 10 seconds (and every 10 chunks during a long run) it writes the time to the setting `payroll_worker_heartbeat_at` (table `app_settings`). If it is
more than a minute old the worker is not running.

## When a run is FAILED
The calculation stopped on an error; the employees already stored stay, the month stays **Locked**, and the worker does **not** retry by itself.
1. Read `job_error` (a plain sentence) and the worker log for the detail (the log line has the period id).
2. Fix the cause (for example the database was unreachable, or a master record is missing).
3. On Payroll generation press **Cancel run** (with a reason). The month is Open again; start the run again.

## Log lines
Every line starts with a UTC time stamp.

| Line | Meaning |
| --- | --- |
| `Payroll worker started (...)` | Process is up |
| `Put N interrupted payroll run(s) back in the queue.` | The previous worker stopped in the middle of a run; it resumes |
| `Payroll run step(s) done this tick: N.` | N chunks (or finishing / removal steps) were done in this 10-second tick |
| `Tick error: ...` | One tick failed (for example the database was unreachable). The worker keeps going and tries again in 10 seconds |
| `Heartbeat error: ...` | The heartbeat could not be written; the worker carries on |
| `Lost the payroll worker lock - stopping.` | The lock connection to MySQL was lost. It finishes the chunk in progress and exits with code 1; the service manager restarts it |
| `SIGINT received - stopping.` / `SIGTERM received - stopping.` | Clean shutdown (Ctrl+C or service stop), then `Payroll worker stopped.` |

## Stopping it
Press Ctrl+C or stop the service. It finishes the chunk in progress, releases its lock and exits. Killing it hard is safe too: the next start resumes the run.
