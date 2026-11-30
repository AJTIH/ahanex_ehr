// The 18 plain lookup lists an employee is registered with. They share one shape (a name, an optional parent, an optional extra
// text, active), so one set of files serves all of them; this file is the only place that tells them apart.
// The key is the URL segment: /settings/hrm/masters/<key>. `table`, `parent.column` and `extra.column` are fixed here and never come from a request.
// Same idea as src/features/doc-master/constants/doc-masters.js.

// Most rows one list screen loads (rule 16). The localities list is the long one: the Kerala post-office localities alone are about 5,100 rows.
export const HR_MASTER_LIST_LIMIT = 10000;

const PIN_PATTERN = /^[1-9][0-9]{5}$/;

function define(key, table, permission, group, title, singular, plural, lead, namePlaceholder, info, { parent = null, extra = null } = {}) {
  return { key, table, permission: `HR.${permission}`, group, title, singular, plural, lead, namePlaceholder, parent, extra, info };
}

const list = [
  // Personal
  define("salutations", "salutations", "SALUTATION", "personal", "Salutations", "salutation", "salutations", "how a person is addressed.", "Mr",
    { whatIsIt: "The title in front of a name, such as Mr, Ms or Dr.", whatItsFor: "It is chosen on the employee registration form and printed on letters and ID cards. A salutation is deactivated, not deleted, so old records keep it.", example: "Mr\nMrs\nDr" }),
  define("blood-groups", "blood_groups", "BLOOD_GROUP", "personal", "Blood groups", "blood group", "blood groups", "the groups an employee can record.", "A+",
    { whatIsIt: "The ABO and Rh blood groups, such as A+ or O-.", whatItsFor: "Chosen on the employee file and used by the emergency and blood-donor lists. Keep exactly the groups people can have; do not add free text.", example: "A+\nAB-\nO+" }),
  define("religions", "religions", "RELIGION", "personal", "Religions", "religion", "religions", "the religions an employee can record.", "Hindu",
    { whatIsIt: "The religion an employee states about themselves.", whatItsFor: "Chosen on the employee file and used for festival-leave rules and statistics. It is optional personal data; a religion is deactivated, not deleted.", example: "Hindu\nChristian\nMuslim" }),
  define("nationalities", "nationalities", "NATIONALITY", "personal", "Nationalities", "nationality", "nationalities", "the countries; each country owns its states.", "Indian",
    { whatIsIt: "The nationality of an employee, and the country that owns a list of states.", whatItsFor: "A state is always filed under a nationality, so addresses can be chosen from country to locality. Staff of other nationalities are added here first.", example: "Indian" },
    {}),
  define("states", "states", "STATE", "personal", "States", "state", "states", "the states of a country; each state owns its districts.", "Kerala",
    { whatIsIt: "A state or union territory of a country.", whatItsFor: "The first step of an address: state, then district, then locality. A state cannot be deactivated while it still has active districts.", example: "Kerala  (Indian)\nTamil Nadu  (Indian)" },
    { parent: { key: "nationalities", column: "nationality_id", label: "Nationality" } }),
  define("districts", "districts", "DISTRICT", "personal", "Districts", "district", "districts", "the districts of a state; each district owns its localities.", "Kollam",
    { whatIsIt: "A district inside a state.", whatItsFor: "The second step of an address. The same district name can exist in two states, but not twice in the same state. A district cannot be deactivated while it has active localities.", example: "Kollam  (Kerala)\nErnakulam  (Kerala)" },
    { parent: { key: "states", column: "state_id", label: "State" } }),
  define("localities", "localities", "LOCALITY", "personal", "Localities", "locality", "localities", "villages, towns and post offices with their PIN code.", "Edanad",
    { whatIsIt: "A village, town or post-office area inside a district, with its 6-digit PIN code.", whatItsFor: "The last step of an address on the employee file. The PIN code is optional but, when given, must be 6 digits and not start with 0. The same locality name may exist in two districts.", example: "Edanad  (Kollam)  691001\nChathannoor  (Kollam)  691572" },
    { parent: { key: "districts", column: "district_id", label: "District" }, extra: { column: "pincode", label: "PIN code", header: "PIN code", help: "6 digits, not starting with 0.", pattern: PIN_PATTERN, message: "Enter a 6-digit PIN code that does not start with 0." } }),
  // Education
  define("education-levels", "education_levels", "EDUCATION_LEVEL", "education", "Education levels", "education level", "education levels", "the level of a course: 10th, graduation, masters and so on.", "Graduation / Diploma",
    { whatIsIt: "The level of education, from school to doctorate.", whatItsFor: "The first step when a qualification is recorded: level, then course. A course always belongs to one level.", example: "10th\nGraduation / Diploma\nMasters / Post-graduation" }),
  define("qualifications", "qualifications", "QUALIFICATION", "education", "Qualifications", "qualification", "qualifications", "named qualifications HR wants to track.", "BSc Nursing",
    { whatIsIt: "A named qualification, such as BSc Nursing or GNM.", whatItsFor: "Used where a post or a registration needs a specific qualification. Courses describe what a person studied; this list names what a post asks for.", example: "BSc Nursing\nGNM\nMHA" }),
  define("courses", "courses", "COURSE", "education", "Courses", "course", "courses", "the courses studied; each belongs to an education level.", "BSc Nursing",
    { whatIsIt: "A course a person studied, such as MBBS or BCA.", whatItsFor: "Chosen on the qualification section of the employee file after the education level. The same course name can sit under two levels, but not twice under the same level.", example: "MBBS  (Graduation / Diploma)\nMD  (Masters / Post-graduation)" },
    { parent: { key: "education-levels", column: "education_level_id", label: "Education level" } }),
  define("specializations", "specializations", "SPECIALIZATION", "education", "Specializations", "specialization", "specializations", "the branch of study inside a course.", "Cardiology",
    { whatIsIt: "The branch of a course a person specialised in, such as Cardiology.", whatItsFor: "Chosen on the qualification section of the employee file. It is one flat list for the whole campus; it is not tied to a single course.", example: "Cardiology\nAnaesthesiology\nComputer Science" }),
  define("boards", "boards", "BOARD", "education", "Boards", "board", "boards", "school boards and examination boards.", "CBSE",
    { whatIsIt: "The board that conducted a school or similar examination.", whatItsFor: "Chosen for 10th and 12th level qualifications. Keep one entry per board.", example: "CBSE\nKerala State Board" }),
  define("universities", "universities", "UNIVERSITY", "education", "Universities", "university", "universities", "universities and institutes that award degrees.", "Kerala University of Health Sciences",
    { whatIsIt: "A university, institute or council that awarded a qualification.", whatItsFor: "Chosen on the qualification section of the employee file. Use the full official name.", example: "Kerala University of Health Sciences\nUniversity of Madras" }),
  define("registration-councils", "registration_councils", "REGISTRATION_COUNCIL", "education", "Registration councils", "registration council", "registration councils", "councils where clinical staff are registered.", "Kerala Nursing Council",
    { whatIsIt: "A professional council with which a doctor, nurse or technician is registered.", whatItsFor: "Chosen with the registration number and expiry date, so renewals can be tracked. Use the official council name.", example: "Kerala Nursing Council\nTravancore Cochin Medical Council" }),
  // Employment
  define("grades", "grades", "GRADE", "employment", "Grades", "grade", "grades", "pay and PF/ESI grades.", "Grade A",
    { whatIsIt: "A grade an employee is placed in for statutory and pay purposes.", whatItsFor: "Chosen on the statutory details of the employee file. A grade is deactivated, not deleted.", example: "Grade A\nGrade B" }),
  define("doctor-types", "doctor_types", "DOCTOR_TYPE", "employment", "Doctor types", "doctor type", "doctor types", "how a doctor is engaged and taxed.", "With TDS",
    { whatIsIt: "The way a doctor is engaged, such as with or without tax deducted at source.", whatItsFor: "Chosen only for doctors on the registration form; it decides how their pay is processed later.", example: "With TDS\nWithout TDS" }),
  define("staff-groups", "staff_groups", "STAFF_GROUP", "employment", "Staff groups", "staff group", "staff groups", "clinical, non-clinical, teaching and similar groups.", "Clinical staff",
    { whatIsIt: "The broad group a member of staff belongs to, such as clinical or non-clinical.", whatItsFor: "Chosen on the registration form and used for reports and rules that differ by group. It is separate from the employment category and the stage.", example: "Clinical staff\nNon-clinical staff\nTeaching staff" }),
  define("banks", "banks", "BANK", "employment", "Banks", "bank", "banks", "banks that pay salaries.", "Federal Bank",
    { whatIsIt: "A bank in which an employee holds the salary account.", whatItsFor: "Chosen on the bank details of the employee file. Only the bank is listed here; branch and IFSC belong to the employee's own record.", example: "Federal Bank\nState Bank of India" }),
];

export const HR_MASTERS = Object.fromEntries(list.map((master) => [master.key, master]));

export const HR_MASTER_GROUPS = [
  { key: "personal", label: "Personal" },
  { key: "education", label: "Education" },
  { key: "employment", label: "Employment" },
];

export function getHrMaster(key) {
  return Object.hasOwn(HR_MASTERS, key) ? HR_MASTERS[key] : null;
}

export const hrMasterPath = (master) => `/settings/hrm/masters/${master.key}`;

// The masters whose parent is `master` (states are the children of nationalities, ...).
export const childMastersOf = (master) => Object.values(HR_MASTERS).filter((candidate) => candidate.parent?.key === master.key);
