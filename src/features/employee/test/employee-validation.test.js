import { describe, expect, it } from "vitest";
import { EMPLOYEE_STATUSES, RENEWAL_ACTIONS, createEmployeeSchema, changeDesignationSchema, employeeFilterSchema, renewalRequestSchema, updateEmployeeSchema } from "@/features/employee/validations/employee-validation";

const validCreate = {
  fullName: " Asha Nair ", mobileNo: "9876543210", email: "", organizationId: "3", departmentId: "30", designationId: "50", employmentCategoryId: "4", joinedOn: "",
  gender: "FEMALE", bloodGroupId: "1", religionId: "2", gradeId: "3", isDoctor: false, permanent: { line1: "12 Temple Road", localityId: "5" }, presentSameAsPermanent: true,
};
const validUpdate = { fullName: "Asha Nair", mobileNo: "", email: "", organizationId: "3", departmentId: "30", designationId: "50", joinedOn: "", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "" };

const messagesAt = (result, field) => result.error.issues.filter((issue) => issue.path[0] === field).map((issue) => issue.message);

describe("createEmployeeSchema", () => {
  it("trims the name, coerces the ids and turns blank optional fields into null", () => {
    expect(createEmployeeSchema.parse(validCreate)).toMatchObject({
      fullName: "Asha Nair", mobileNo: "9876543210", email: null, organizationId: 3, departmentId: 30, designationId: 50,
      employmentCategoryId: 4, staffGroupId: null, previousPersonId: null, joinedOn: null, secondaryPhone: null, landline: null, dateOfBirth: null,
      gender: "FEMALE", bloodGroupId: 1, religionId: 2, gradeId: 3, isDoctor: false, doctorTypeId: null, presentSameAsPermanent: true,
      permanent: { line1: "12 Temple Road", line2: null, pincode: null, localityId: 5 },
    });
  });

  it("missing optional fields become null too", () => {
    const { mobileNo, ...rest } = validCreate;
    const parsed = createEmployeeSchema.parse({ ...rest, mobileNo: "9876543210", fullName: "Asha" });
    expect(parsed).toMatchObject({ email: null, joinedOn: null, staffGroupId: null, previousPersonId: null });
  });

  it("makes the mobile number mandatory", () => {
    for (const mobileNo of ["", "   ", undefined]) {
      const result = createEmployeeSchema.safeParse({ ...validCreate, mobileNo });
      expect(result.success, String(mobileNo)).toBe(false);
      expect(messagesAt(result, "mobileNo").length).toBeGreaterThan(0);
    }
  });

  it("needs gender, blood group, religion, grade and a permanent address with a region", () => {
    for (const patch of [{ gender: "" }, { bloodGroupId: "" }, { religionId: "" }, { gradeId: "" }, { permanent: { line1: "", localityId: "5" } }, { permanent: { line1: "x", localityId: "" } }]) {
      expect(createEmployeeSchema.safeParse({ ...validCreate, ...patch }).success, JSON.stringify(patch)).toBe(false);
    }
  });

  it("asks for the doctor type only when the employee is a doctor", () => {
    expect(createEmployeeSchema.safeParse({ ...validCreate, isDoctor: true }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ ...validCreate, isDoctor: true, doctorTypeId: "2" }).success).toBe(true);
    expect(createEmployeeSchema.safeParse({ ...validCreate, isDoctor: false, doctorTypeId: "" }).success).toBe(true);
  });

  it("needs a present address unless it is the same as the permanent one", () => {
    expect(createEmployeeSchema.safeParse({ ...validCreate, presentSameAsPermanent: false }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ ...validCreate, presentSameAsPermanent: false, present: { line1: "Flat 4", localityId: "6" } }).success).toBe(true);
  });

  it("an empty present address behind the same-as-permanent tick is nothing, not an error", () => {
    const parsed = createEmployeeSchema.safeParse({ ...validCreate, presentSameAsPermanent: true, present: { line1: "", line2: "", pincode: "", localityId: "" } });
    expect(parsed.success).toBe(true);
    expect(parsed.data.present).toBeNull();
    expect(createEmployeeSchema.safeParse({ ...validCreate, presentSameAsPermanent: false, present: { line1: "", line2: "", pincode: "", localityId: "" } }).success).toBe(false);
  });

  it("refuses a date of birth in the future or before 1900, and a bad PIN code", () => {
    expect(createEmployeeSchema.safeParse({ ...validCreate, dateOfBirth: "2999-01-01" }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ ...validCreate, dateOfBirth: "1899-12-31" }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ ...validCreate, dateOfBirth: "1990-05-01" }).success).toBe(true);
    expect(createEmployeeSchema.safeParse({ ...validCreate, permanent: { line1: "x", localityId: "5", pincode: "12345" } }).success).toBe(false);
  });

  it("takes no employee number, status or leaving date (the server issues the number)", () => {
    const parsed = createEmployeeSchema.parse({ ...validCreate, employeeNo: "HACK-1", status: "LEFT", leftOn: "2026-01-01", effectiveFrom: "2026-01-01" });
    for (const key of ["employeeNo", "status", "leftOn", "effectiveFrom"]) expect(parsed).not.toHaveProperty(key);
  });

  it("needs a name of at most 150 characters", () => {
    const blank = createEmployeeSchema.safeParse({ ...validCreate, fullName: "   " });
    expect(blank.success).toBe(false);
    expect(messagesAt(blank, "fullName")).toContain("Enter the full name.");
    expect(createEmployeeSchema.safeParse({ ...validCreate, fullName: "x".repeat(150) }).success).toBe(true);
    expect(createEmployeeSchema.safeParse({ ...validCreate, fullName: "x".repeat(151) }).success).toBe(false);
  });

  it("accepts a mobile number of 7 to 20 digits and spaces with an optional leading +", () => {
    for (const mobileNo of ["9876543210", "+91 98765 43210", "0474 2721111", "1234567"]) {
      expect(createEmployeeSchema.parse({ ...validCreate, mobileNo }).mobileNo).toBe(mobileNo);
    }
    expect(createEmployeeSchema.parse({ ...validCreate, mobileNo: " 9876543210 " }).mobileNo).toBe("9876543210");
  });

  it("refuses a mobile number that is too short, too long or has other characters", () => {
    for (const mobileNo of ["123456", "9".repeat(21), "98765-43210", "98765x3210", "91+9876543210", "(0474) 2721111"]) {
      const result = createEmployeeSchema.safeParse({ ...validCreate, mobileNo });
      expect(result.success, mobileNo).toBe(false);
      expect(messagesAt(result, "mobileNo")).toContain("Enter a valid mobile number.");
    }
  });

  it("accepts a real email address (trimmed) and refuses anything else", () => {
    expect(createEmployeeSchema.parse({ ...validCreate, email: " asha@example.in " }).email).toBe("asha@example.in");
    for (const email of ["not-an-email", "asha@", "@example.in", "asha example@x.in"]) {
      const result = createEmployeeSchema.safeParse({ ...validCreate, email });
      expect(result.success, email).toBe(false);
      expect(messagesAt(result, "email")).toContain("Enter a valid email address.");
    }
    expect(createEmployeeSchema.safeParse({ ...validCreate, email: `${"a".repeat(190)}@example.in` }).success).toBe(false);
  });

  it("needs an organization, a department and a designation, each with its own message", () => {
    const result = createEmployeeSchema.safeParse({ ...validCreate, organizationId: "", departmentId: "", designationId: "" });
    expect(result.success).toBe(false);
    expect(messagesAt(result, "organizationId")).toContain("Choose an organization.");
    expect(messagesAt(result, "departmentId")).toContain("Choose a department.");
    expect(messagesAt(result, "designationId")).toContain("Choose a designation.");
  });

  it("needs an employment category, and takes an optional staff group and former person", () => {
    const result = createEmployeeSchema.safeParse({ ...validCreate, employmentCategoryId: "" });
    expect(result.success).toBe(false);
    expect(messagesAt(result, "employmentCategoryId")).toContain("Choose an employment category.");
    expect(createEmployeeSchema.parse({ ...validCreate, staffGroupId: "7", previousPersonId: "9" })).toMatchObject({ staffGroupId: 7, previousPersonId: 9 });
  });

  it("refuses an id that is not a positive whole number", () => {
    for (const departmentId of ["abc", "0", "-4", "1.5", "3 OR 1=1"]) {
      expect(createEmployeeSchema.safeParse({ ...validCreate, departmentId }).success, departmentId).toBe(false);
    }
  });

  it("the joining date must be a real calendar day in YYYY-MM-DD form", () => {
    expect(createEmployeeSchema.parse({ ...validCreate, joinedOn: "2026-01-05" }).joinedOn).toBe("2026-01-05");
    expect(createEmployeeSchema.parse({ ...validCreate, joinedOn: "2024-02-29" }).joinedOn).toBe("2024-02-29"); // a leap day
    for (const joinedOn of ["2026-02-30", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "05/01/2026", "2026-1-5", "2026-01-05T00:00:00Z", "tomorrow"]) {
      expect(createEmployeeSchema.safeParse({ ...validCreate, joinedOn }).success, joinedOn).toBe(false);
    }
  });

  it("says why a date like 30 February is refused", () => {
    const result = createEmployeeSchema.safeParse({ ...validCreate, joinedOn: "2026-02-30" });
    expect(messagesAt(result, "joinedOn")).toEqual(["Enter a real date."]);
  });
});

describe("updateEmployeeSchema", () => {
  it("accepts an ordinary change and turns the blank dates into null", () => {
    expect(updateEmployeeSchema.parse(validUpdate)).toEqual({
      fullName: "Asha Nair", mobileNo: null, email: null, organizationId: 3, departmentId: 30, designationId: 50, staffGroupId: null,
      joinedOn: null, effectiveFrom: null, status: "ACTIVE", leftOn: null, endReason: null,
    });
  });

  it("takes the loaded mobile number / e-mail as optional extras: absent stays absent, blank becomes null", () => {
    const parsed = updateEmployeeSchema.parse(validUpdate);
    expect(parsed.loadedMobileNo).toBeUndefined();
    expect(parsed.loadedEmail).toBeUndefined();
    const withLoaded = updateEmployeeSchema.parse({ ...validUpdate, loadedMobileNo: " 9876543210 ", loadedEmail: "" });
    expect(withLoaded.loadedMobileNo).toBe("9876543210");
    expect(withLoaded.loadedEmail).toBeNull();
    expect(updateEmployeeSchema.parse({ ...validUpdate, loadedMobileNo: null }).loadedMobileNo).toBeNull();
  });

  it("allows the organization to change (a transfer) and needs one", () => {
    expect(updateEmployeeSchema.parse({ ...validUpdate, organizationId: 9 }).organizationId).toBe(9);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, organizationId: "" }).success).toBe(false);
  });

  it("has no employee number to edit (the server issues it)", () => {
    expect(updateEmployeeSchema.parse({ ...validUpdate, employeeNo: "HACK-1" })).not.toHaveProperty("employeeNo");
  });

  it("takes an end reason from the fixed list, or blank", () => {
    expect(updateEmployeeSchema.parse({ ...validUpdate, status: "LEFT", leftOn: "2026-06-30", endReason: "RESIGNED" }).endReason).toBe("RESIGNED");
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, endReason: "FIRED" }).success).toBe(false);
  });

  it("the status is ACTIVE, CLOSED or LEFT, and is required", () => {
    expect(EMPLOYEE_STATUSES).toEqual(["ACTIVE", "CLOSED", "LEFT"]);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, status: "RETIRED" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, status: "left" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, status: undefined }).success).toBe(false);
  });

  it("LEFT needs the day the employee left", () => {
    const result = updateEmployeeSchema.safeParse({ ...validUpdate, status: "LEFT", leftOn: "" });
    expect(result.success).toBe(false);
    expect(messagesAt(result, "leftOn")).toEqual(["Enter the day the employee left."]);
    expect(updateEmployeeSchema.parse({ ...validUpdate, status: "LEFT", leftOn: "2026-06-30" })).toMatchObject({ status: "LEFT", leftOn: "2026-06-30" });
  });

  it("ACTIVE with a leaving date is refused", () => {
    const result = updateEmployeeSchema.safeParse({ ...validUpdate, status: "ACTIVE", leftOn: "2026-06-30" });
    expect(result.success).toBe(false);
    expect(messagesAt(result, "leftOn")).toEqual(["Clear this date, or set the status to Left."]);
  });

  it("the leaving date cannot be before the joining date (the same day is fine)", () => {
    const result = updateEmployeeSchema.safeParse({ ...validUpdate, joinedOn: "2026-01-05", status: "LEFT", leftOn: "2026-01-04" });
    expect(result.success).toBe(false);
    expect(messagesAt(result, "leftOn")).toEqual(["This cannot be before the joining date."]);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, joinedOn: "2026-01-05", status: "LEFT", leftOn: "2026-01-05" }).success).toBe(true);
  });

  it("every date field must be a real date", () => {
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, effectiveFrom: "2026-02-30" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, joinedOn: "2026-06-31" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, status: "LEFT", leftOn: "2026-02-30" }).success).toBe(false);
    expect(updateEmployeeSchema.parse({ ...validUpdate, effectiveFrom: "2026-03-01" }).effectiveFrom).toBe("2026-03-01");
  });

  it("keeps the name, contact and placement rules of the create form", () => {
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, fullName: " " }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, mobileNo: "12" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, email: "nope" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, departmentId: "" }).success).toBe(false);
    expect(updateEmployeeSchema.safeParse({ ...validUpdate, designationId: "" }).success).toBe(false);
  });
});

describe("employeeFilterSchema", () => {
  it("defaults to the active employees with no other filter", () => {
    expect(employeeFilterSchema.parse({})).toEqual({ q: "", organizationId: null, departmentId: null, status: "ACTIVE", stage: null });
  });

  it("reads good values from the URL", () => {
    expect(employeeFilterSchema.parse({ q: "  asha ", organizationId: "3", departmentId: "30", status: "LEFT" })).toEqual({
      q: "asha", organizationId: 3, departmentId: 30, status: "LEFT", stage: null,
    });
    expect(employeeFilterSchema.parse({ stage: "CONTRACT" }).stage).toBe("CONTRACT");
    expect(employeeFilterSchema.parse({ stage: "BOGUS" }).stage).toBeNull();
    expect(employeeFilterSchema.parse({ status: "ALL" }).status).toBe("ALL");
    expect(employeeFilterSchema.parse({ status: "ACTIVE" }).status).toBe("ACTIVE");
  });

  it("cuts the search to 60 characters", () => {
    expect(employeeFilterSchema.parse({ q: "x".repeat(200) }).q).toHaveLength(60);
  });

  it("drops a bad value instead of raising an error", () => {
    for (const bad of ["abc", "-3", "1.5", "1 OR 1=1", "", ["1", "2"], { id: 1 }, null]) {
      const parsed = employeeFilterSchema.parse({ organizationId: bad, departmentId: bad });
      expect(parsed, JSON.stringify(bad)).toMatchObject({ organizationId: null, departmentId: null });
    }
    for (const bad of ["left", "Left", "GONE", "x; DROP TABLE employees", ["LEFT"], 1, null]) {
      expect(employeeFilterSchema.parse({ status: bad }).status, JSON.stringify(bad)).toBe("ACTIVE");
    }
    for (const bad of [["a", "b"], 7, null, { $ne: "" }]) {
      expect(employeeFilterSchema.parse({ q: bad }).q, JSON.stringify(bad)).toBe("");
    }
  });
});

describe("renewalRequestSchema - renew, convert or close", () => {
  it("offers exactly the three conditions", () => {
    expect(RENEWAL_ACTIONS).toEqual(["RENEW", "CONVERT", "CLOSE"]);
  });

  it("renew and convert need the category and the start day of the next term", () => {
    for (const action of ["RENEW", "CONVERT"]) {
      expect(renewalRequestSchema.parse({ action, categoryId: "3", termStart: "2026-12-02" })).toMatchObject({ action, categoryId: 3, termStart: "2026-12-02" });
      const missing = renewalRequestSchema.safeParse({ action });
      expect(missing.success).toBe(false);
      expect(messagesAt(missing, "categoryId")).toEqual(["Choose an employment category."]);
      expect(messagesAt(missing, "termStart")).toEqual(["Enter the date the next term starts."]);
    }
  });

  it("closing the contract needs neither a category nor a start day", () => {
    expect(renewalRequestSchema.parse({ action: "CLOSE" })).toMatchObject({ action: "CLOSE" });
    expect(renewalRequestSchema.safeParse({ action: "CLOSE", categoryId: null, termStart: null }).success).toBe(true);
  });

  it("refuses an unknown condition and a made-up start day", () => {
    expect(renewalRequestSchema.safeParse({ action: "EXTEND" }).success).toBe(false);
    expect(renewalRequestSchema.safeParse({ action: "RENEW", categoryId: 3, termStart: "2026-02-31" }).success).toBe(false);
  });
});

describe("changeDesignationSchema", () => {
  it("coerces the id and keeps a real day", () => {
    expect(changeDesignationSchema.parse({ designationId: "51", effectiveFrom: "2026-03-01" })).toEqual({ designationId: 51, effectiveFrom: "2026-03-01" });
  });

  it("needs a designation and a real day", () => {
    expect(messagesAt(changeDesignationSchema.safeParse({ designationId: "", effectiveFrom: "2026-03-01" }), "designationId")).toEqual(["Choose a designation."]);
    expect(changeDesignationSchema.safeParse({ designationId: 51, effectiveFrom: "" }).success).toBe(false);
    expect(changeDesignationSchema.safeParse({ designationId: 51 }).success).toBe(false);
    expect(changeDesignationSchema.safeParse({ designationId: 51, effectiveFrom: "2026-02-30" }).success).toBe(false);
  });

  it("drops anything else sent with it (the organization and department cannot be changed here)", () => {
    expect(changeDesignationSchema.parse({ designationId: 51, effectiveFrom: "2026-03-01", departmentId: 31, organizationId: 4 })).toEqual({ designationId: 51, effectiveFrom: "2026-03-01" });
  });
});
