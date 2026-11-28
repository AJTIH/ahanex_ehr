# Runbook — the punch worker

Status: **written 2026-11-25, not yet rehearsed.** Design: [`design-hrm-attendance-punches.md`](./design-hrm-attendance-punches.md). Plan: [`plan-hrm-attendance-punches-s1.md`](./plan-hrm-attendance-punches-s1.md).

## What it does
A small separate program that copies **new punches from the ZK software's database into Ahanex**. It never writes to the ZK database and never talks to a device: it only
reads `zketco_tmck.iclock_transaction` (ZKBio Time) with a `SELECT`-only account, in a READ ONLY session, by id watermark. The employees stay registered in the ZK software
(with the same Emp No) and the ZK software keeps pushing them to the devices, exactly as today.

Every 10 seconds it records a heartbeat and asks the Punch sync page's settings whether a poll is due: the **interval** (default 2 minutes) has passed since the last poll, or someone
pressed **Run now**. A poll reads up to 20 batches of 5,000 rows, writes each batch in one transaction together with the watermark, then matches earlier unmatched punches whose
Emp No now exists. A failed poll changes nothing; the next one reads the same rows again.

## Set up
1. **Apply migration `0075`** (`npm run db:migrate`): the four `attendance_*` tables, the three `HR.PUNCHSYNC.*` rights and one sync row per campus (first import day **1 October 2026**, switched **off**).
2. **The read-only account on the ZK server.** Created on 2026-11-25 for the development server: `medinex_ro`, `SELECT` on `zketco_tmck.iclock_transaction` only, allowed from that server's address only. For **another server** (production) the ZK server's administrator runs, with that server's address and a new password:
   `CREATE USER 'medinex_ro'@'<medinex-server-ip>' IDENTIFIED BY '<new password>' WITH MAX_USER_CONNECTIONS 4;`
   `GRANT SELECT ON zketco_tmck.iclock_transaction TO 'medinex_ro'@'<medinex-server-ip>';`
   Never use an administrator account (`webadmin`) in `.env`.
3. **`.env`** on the Ahanex server: `ZK_DB_HOST`, `ZK_DB_PORT` (3306), `ZK_DB_USER`, `ZK_DB_PASSWORD`, `ZK_DB_NAME` (`zketco_tmck`), `ZK_PUNCH_TABLE` (`iclock_transaction`). The Punch sync page says only "Configured" or "Not configured"; it never shows the values.
4. **Start the worker:** `npm run punch:worker` — keep it running (a Windows service or pm2, like the HR worker). Only one worker can run at a time (a named MySQL lock `chams_punch_worker`); a second one exits with a message.
5. **Switch the sync on:** Settings → HRM settings → **Punch sync** → "Copy punches from the ZK software" → Save. The first run copies from the first row uploaded on the start day; older rows are not copied. The start day cannot change after the first import.

## Reading the Punch sync page
- **Worker:** "running" when the heartbeat is under 3 minutes old. If it says "not running", start the worker.
- **Source:** "Configured" / "Not configured". A poll that cannot read the ZK database is recorded FAILED with the sentence "The ZK database could not be read."; the real reason is in the worker's own log (the console), never on the page.
- **Last punch received / Punches today:** if the last punch is old on a working day, the devices or the ZK software are not delivering.
- **Unmatched:** punches whose code is not an Emp No (yet). They match by themselves when the employee is added. A growing number usually means people registered in the ZK software but not in Ahanex.
- **Bad clock:** punches from a device whose clock is wrong (before 2020 or more than a day ahead). They are kept and never used. Fix the device's clock.
- **Devices:** every device that punched. Switch **Counts for attendance** off for a lift or door controller. (From the next slice the attendance screens use only devices that count.)
- **Run now** asks the worker to poll within about 10 seconds (it works while the sync is off, too).

## When the ZK server is down
Polls are recorded FAILED and nothing else happens; the watermark does not move. When the server is back the next poll reads everything missed. There is nothing to repair.

## What it never does
Write to the ZK database; connect to a device; delete or change a punch (the only later change is an unmatched punch becoming matched); log or show the ZK host, user or password.
