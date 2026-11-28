# Runbook — the profile encryption key (`PROFILE_ENCRYPTION_KEY`)

What it protects: the **statutory** (PAN, Aadhaar, passport, licence, PF / UAN / ESI / NPS / LWF numbers) and **bank account** values on the employee profile. They are encrypted in the database (`person_statutory`, `person_bank`) with AES-256-GCM; only the last four characters are stored in clear, to show `••••1234`. PAN and Aadhaar also keep a keyed hash so a number already recorded for another person is refused. Plan: [`plan-profile-3-sensitive.md`](./plan-profile-3-sensitive.md).

## Before anyone saves a value in production

1. **Create your own key** (32 random bytes, base64):
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
2. Put it in the production `.env` as `PROFILE_ENCRYPTION_KEY=...` and restart the app.
3. **Back it up off the server** (a password manager or a sealed envelope held by two people). **If the key is lost, every stored PAN, Aadhaar, passport, licence, PF/UAN/ESI/NPS/LWF number and bank account number becomes unreadable** and has to be typed in again. The last four digits shown on screen would remain.
4. **Never use the key in `.env.example`.** It is a public development value. **Production refuses it**: with `NODE_ENV=production` the app treats it like a missing key ("Profile encryption is not available.", nothing saved). A server set up by copying `.env.example` therefore fails closed until you set your own key. (The automated tests use a different key of their own.)
5. **Restrict the `.env` file**: readable only by the account that runs the app (for example `chmod 600 .env`, owner = the service user; on Windows remove every other user from the file's permissions).
6. **Keep the key out of the database backups.** Do not put `.env` (or the key) in the same backup, folder or archive as the MySQL dumps: a dump plus the key together give every value in clear, which defeats the encryption. Store the key backup separately (step 3) and the dumps separately.

## Deploying the feature

- **Apply migration `0050_create_person_sensitive.sql` before, or together with, the code.** If the code is live without the tables, users who hold both keys get an error on the profile page (the Statutory and Bank sections read `person_statutory` / `person_bank`).
- Set `PROFILE_ENCRYPTION_KEY` (steps 1 - 5) before the first user saves a value.

## After a restore or on a new server

Before anyone saves anything, do **one Reveal check**: open a profile that has a stored PAN or account number and press **Reveal**. If the real value appears, the key matches the data. If it says "Couldn't show this value", the key does not match the restored data: **stop, do not let anyone save**, and put the right key in `.env` (a save with the wrong key would mix values encrypted under two keys).

## Rules

- Do not change the key once values are saved. A changed key makes the old values unreadable (stored values start with `v1:`, the key version; a later rotation will re-encrypt in place and is not built yet).
- A changed key also **silently stops duplicate detection** for the old rows: the PAN / Aadhaar hashes are keyed, so a number saved under the old key no longer matches the same number typed under the new key, and a duplicate would be accepted without any error.
- Missing or malformed key: saving and **Reveal** fail with "Profile encryption is not available." and nothing is saved in plain text. The masked screen still opens.
- The key is read from the environment on every use; a restart is needed after changing `.env`.
- Opening a profile writes `SENSITIVE_READ` audit rows (two per page view: statutory and bank) and every **Reveal** writes its own row naming the field kind, never the value. Watch the audit volume.

## Access (two keys)

A user sees these sections only with **both**: a role that holds `HR.SENSITIVE.VIEW` (for the person's organization / department) **and** the user's own "Allow sensitive-data access" switch, which only a Super Administrator or Administrator can set. Otherwise the sections show "Restricted" and the server never reads the values.

## If the key is compromised

There is **no rotation tool yet**. If the key may have been seen by someone who should not have it (a leaked `.env`, a lost backup, a former administrator):

1. Generate a new key (step 1). The app holds one key at a time, so the old values cannot be read back after the switch; do not copy them out in bulk.
2. Put the new key in `.env` and restart. Every stored value is now unreadable to the app (Reveal fails) and the duplicate check no longer matches old rows.
3. **Re-enter the values** from the source documents (the employee's PAN card, Aadhaar, bank letter...): for each person, an authorised user with both keys replaces each statutory number and bank account number. Until a value is re-entered, only its last four characters remain visible.
4. Record the incident and the re-entry in the change log; the audit trail shows who re-entered which field (names only).
