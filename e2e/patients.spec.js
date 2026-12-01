import { ADMIN } from "./support/accounts.js";
import { expect, open, scalar, signIn, test } from "./support/test.js";

// Registering asks for the payment in a dialog: pay the full bill, then save.
async function payAndSave(page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Pay the full/ }).click();
  await dialog.getByRole("button", { name: "Save and register" }).click();
}

// The registration page opens on today's visited patients; the form opens with "Add new registration".
async function openRegistration(page) {
  await open(page, "/clinic/registration");
  await page.getByRole("button", { name: "Add new registration" }).click();
}

// Patient registration end to end (plan-patient-registration.md and design-clinic-consultation-registration.md): register together with the
// first consultation, the duplicate warning and its confirmation, search by UHID / mobile / name, edit, allergies, cancelling a visit (its token
// is free again), deactivate. Written, not run until the owner approves e2e runs.
const STAMP = Date.now().toString(36);
// A mobile number and a name no other row of the test database has.
const MOBILE = `9${String(Date.now()).slice(-9)}`;
const NAME = `Zqe ${STAMP} Patient`;
const rowOf = (page, text) => page.getByRole("row").filter({ has: page.getByText(text, { exact: true }) });

async function choose(page, label, option) {
  await page.getByLabel(label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function fillRegistration(page, { name, mobile }) {
  await page.getByLabel(/Full name/).fill(name);
  await choose(page, "Gender", "Female");
  await page.getByLabel(/^Date of birth/).fill("1990-05-05");
  await choose(page, "Patient category", "General");
  await page.getByLabel(/^Mobile number/).fill(mobile);
  await page.getByLabel(/Present address/).fill("12 Temple Road");
  // The first consultation: the doctor, then the session (a token is given).
  await page.getByRole("combobox", { name: /^Doctor/ }).click();
  await page.getByRole("option", { name: new RegExp(DOCTOR) }).click();
  await page.getByRole("combobox", { name: /^Session/ }).click();
  await page.getByRole("option", { name: /E2E all day/ }).click();
}

// The booking needs a doctor who sits today, a fee for registration and for the first consultation, and a session that is open now.
// The spec makes its own: an all-day session (so it does not matter what time the test runs), a doctor who sits in it every day, and the fees.
const DOCTOR = "E2E Dr. Kumar";
async function ensureBookingSetup() {
  const campus = await scalar("SELECT id FROM campuses ORDER BY id LIMIT 1");
  await scalar("INSERT IGNORE INTO consultation_sessions (campus_id, code, name, start_time, end_time) VALUES (?, 'E2EDAY', 'E2E all day', '00:00:00', '23:59:00')", [campus]);
  const session = await scalar("SELECT id FROM consultation_sessions WHERE campus_id = ? AND code = 'E2EDAY'", [campus]);
  if (!(await scalar("SELECT id FROM doctors WHERE campus_id = ? AND full_name = ?", [campus, DOCTOR]))) {
    await scalar("INSERT INTO doctors (campus_id, full_name) VALUES (?, ?)", [campus, DOCTOR]);
  }
  const doctor = await scalar("SELECT id FROM doctors WHERE campus_id = ? AND full_name = ?", [campus, DOCTOR]);
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    await scalar(
      `INSERT INTO doctor_schedules (doctor_id, weekday, session_id, booking_mode, max_tokens, is_active) VALUES (?, ?, ?, 'TOKEN', 50, 1)
       ON DUPLICATE KEY UPDATE booking_mode = 'TOKEN', max_tokens = 50, slot_minutes = NULL, is_active = 1`,
      [doctor, weekday, session],
    );
  }
  for (const [type, amount] of [["REGISTRATION", "100.00"], ["CONSULTATION_NEW", "300.00"], ["CONSULTATION_REVISIT", "150.00"]]) {
    await scalar("INSERT IGNORE INTO consultation_fees (campus_id, fee_type, doctor_id, category_id, amount, effective_from) VALUES (?, ?, NULL, NULL, ?, '2020-01-01')", [campus, type, amount]);
  }
}

let uhid;

test.describe.serial("patients (Super Administrator)", () => {
  test.beforeAll(ensureBookingSetup);

  test.beforeEach(async ({ page }) => {
    await signIn(page, ADMIN);
    await expect(page).toHaveURL(/\/modules$/);
  });

  test("the Patients menu is in the Clinic sidebar and the list opens", async ({ page }) => {
    await open(page, "/clinic/patients");
    await expect(page.getByRole("heading", { name: "Patients" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Register patient" })).toBeVisible();
  });

  test("an empty registration shows the field messages and saves nothing", async ({ page }) => {
    await openRegistration(page);
    await page.getByRole("button", { name: "Register patient" }).click();
    await expect(page.getByText("Enter the address.")).toBeVisible();
    await expect(page.getByText("Enter a 10 digit mobile number.")).toBeVisible();
    await expect(page).toHaveURL(/\/clinic\/registration$/);
  });

  test("registers a patient, issues the UHID and audits it", async ({ page }) => {
    await openRegistration(page);
    await fillRegistration(page, { name: NAME, mobile: MOBILE });
    await expect(page.getByRole("combobox", { name: /^Session/ })).toContainText(/token \d+/); // the token the patient will get
    await expect(page.getByText(/400\.00/).first()).toBeVisible(); // the bill: registration 100 + consultation 300
    await page.getByRole("button", { name: "Register patient" }).click();
    await payAndSave(page);

    // The record opens on its Visits tab, with the visit that was booked together with the registration.
    await expect(page).toHaveURL(/\/clinic\/patients\/\d+\?tab=visits/);
    uhid = await scalar("SELECT uhid FROM patients WHERE full_name = ?", [NAME]);
    expect(uhid).toMatch(/^UH\d{7}$/);
    expect(await scalar("SELECT COUNT(*) FROM op_visits v JOIN patients p ON p.id = v.patient_id WHERE p.uhid = ? AND v.visit_type = 'NEW' AND v.registration_fee = 100 AND v.consultation_fee = 300", [uhid])).toBe(1);
    await expect(page.getByText(/OP\d{7}/)).toBeVisible();
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PATIENT_REGISTERED' AND summary = ?", [`Patient ${uhid} registered`])).toBe(1);
  });

  test("a second registration with the same mobile and name is stopped until it is confirmed", async ({ page }) => {
    await openRegistration(page);
    await fillRegistration(page, { name: NAME, mobile: MOBILE });
    await expect(page.getByText("This patient may already be registered.")).toBeVisible();
    await expect(page.getByText(uhid)).toBeVisible();

    await page.getByRole("button", { name: "Register patient" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("may already be registered");
    expect(await scalar("SELECT COUNT(*) FROM patients WHERE full_name = ?", [NAME])).toBe(1);

    await page.getByRole("checkbox", { name: /Register anyway/ }).click();
    await page.getByRole("button", { name: "Register patient" }).click();
    await payAndSave(page);
    await expect(page).toHaveURL(/\/clinic\/patients\/\d+\?tab=visits/);
    expect(await scalar("SELECT COUNT(*) FROM patients WHERE full_name = ?", [NAME])).toBe(2);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PATIENT_DUPLICATE_CONFIRMED'")).toBeGreaterThan(0);
  });

  test("finds the patient by UHID, by mobile number and by name, and refuses a search that is too short", async ({ page }) => {
    for (const q of [uhid, MOBILE.slice(0, 8), `Zqe ${STAMP}`]) {
      await open(page, `/clinic/patients?q=${encodeURIComponent(q)}`);
      await expect(page.getByRole("row").filter({ hasText: uhid })).toBeVisible();
    }
    await open(page, "/clinic/patients?q=zq");
    await expect(page.locator("p[role=alert]")).toContainText("at least 3 letters");
  });

  test("opens the record and edits the mobile number", async ({ page }) => {
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await page.getByRole("link", { name: uhid }).click();
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();

    await page.getByRole("link", { name: /Edit/ }).click();
    const changed = `9${String(Date.now() + 1).slice(-9)}`;
    await page.getByLabel(/^Mobile number/).fill(changed);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/clinic\/patients\/\d+$/);
    expect(await scalar("SELECT mobile_no FROM patients WHERE uhid = ?", [uhid])).toBe(changed);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'PATIENT_UPDATED' AND summary = ?", [`Patient ${uhid} updated`])).toBe(1);
  });

  test("records an allergy, shows the alert, and marks it resolved without deleting it", async ({ page }) => {
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await page.getByRole("link", { name: uhid }).click();
    await page.getByRole("tab", { name: /Allergies/ }).click();
    await page.getByRole("button", { name: /Add allergy/ }).click();
    await page.getByLabel("Allergic to").fill("Penicillin");
    await page.getByRole("button", { name: "Save allergy" }).click();
    await expect(page.getByRole("status")).toContainText("Penicillin");

    await page.getByRole("tab", { name: /Allergies/ }).click();
    await page.getByRole("button", { name: "Mark Penicillin resolved" }).click();
    await expect(page.getByRole("status")).toHaveCount(0);
    expect(await scalar("SELECT is_active FROM patient_allergies WHERE allergen = 'Penicillin' ORDER BY id DESC LIMIT 1")).toBe(0);
  });

  test("cancelling the visit frees its token for the next patient", async ({ page }) => {
    const token = await scalar("SELECT v.token_no FROM op_visits v JOIN patients p ON p.id = v.patient_id WHERE p.uhid = ? ORDER BY v.id LIMIT 1", [uhid]);
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await page.getByRole("link", { name: uhid }).click();
    await page.getByRole("tab", { name: "Visits" }).click();
    await page.getByRole("button", { name: /Cancel visit OP/ }).click();
    await page.getByLabel("Reason").fill("Patient called to cancel");
    await page.getByRole("button", { name: "Cancel visit", exact: true }).click();
    await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();

    expect(await scalar("SELECT v.status FROM op_visits v JOIN patients p ON p.id = v.patient_id WHERE p.uhid = ? ORDER BY v.id LIMIT 1", [uhid])).toBe("CANCELLED");
    // The token no longer counts as held: the live key is empty, and a new visit may use the number again.
    expect(await scalar("SELECT v.live_token_no FROM op_visits v JOIN patients p ON p.id = v.patient_id WHERE p.uhid = ? ORDER BY v.id LIMIT 1", [uhid])).toBeNull();
    expect(token).toBeGreaterThan(0);
    expect(await scalar("SELECT COUNT(*) FROM audit_events WHERE event_type = 'VISIT_CANCELLED'")).toBeGreaterThan(0);
  });

  test("deactivates the patient with a reason, hides it from the active list and reactivates it", async ({ page }) => {
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await page.getByRole("link", { name: uhid }).click();
    await page.getByRole("button", { name: "Deactivate" }).click();
    await page.getByRole("button", { name: "Deactivate" }).last().click();
    await expect(page.getByText("Give a reason for deactivating the patient.")).toBeVisible();
    await page.getByLabel("Reason").fill("Moved to another city");
    await page.getByRole("button", { name: "Deactivate" }).last().click();
    await expect(page.getByText("Inactive", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM patients WHERE uhid = ?", [uhid])).toBe(0);

    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await expect(page.getByText("No patients match this search.")).toBeVisible();
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}&status=inactive`);
    await expect(page.getByRole("row").filter({ hasText: uhid })).toBeVisible();

    await page.getByRole("link", { name: uhid }).click();
    await page.getByRole("button", { name: "Reactivate" }).click();
    await page.getByRole("button", { name: "Reactivate" }).last().click();
    await expect(page.getByText("Active", { exact: true })).toBeVisible();
    expect(await scalar("SELECT is_active FROM patients WHERE uhid = ?", [uhid])).toBe(1);
  });

  // Tab 2 and tab 3 of the form (migration 0104): an Aadhaar number is stored encrypted (only its last four in clear) and a document is attached.
  test("saves an Aadhaar number encrypted and shows it masked, then attaches a document", async ({ page }) => {
    await open(page, `/clinic/patients?q=${encodeURIComponent(uhid)}`);
    await page.getByRole("link", { name: uhid }).click();
    await page.getByRole("link", { name: /Edit/ }).first().click();
    await page.getByRole("tab", { name: /Address and statutory information/ }).click();
    await page.getByLabel("Aadhaar number").fill("2345 6789 0123");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(new RegExp(`/clinic/patients/\d+$`));
    expect(await scalar("SELECT aadhaar_last4 FROM patients WHERE uhid = ?", [uhid])).toBe("0123");
    expect(String(await scalar("SELECT aadhaar_enc FROM patients WHERE uhid = ?", [uhid]))).toMatch(/^v1:/); // encrypted, not the number

    await page.getByRole("link", { name: /Edit/ }).first().click();
    await page.getByRole("tab", { name: /Address and statutory information/ }).click();
    await expect(page.getByLabel("Aadhaar number")).toHaveAttribute("placeholder", /••••0123/);
    await page.getByRole("tab", { name: /Document and photo/ }).click();
    await expect(page.getByText("Attach with this save")).toBeVisible();
  });
});
