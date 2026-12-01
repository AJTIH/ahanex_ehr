// What kinds of file each upload purpose accepts. A module registers its purpose here (with its own
// permission and size limit); the shared upload service never decides business access on its own.
//
// `types` maps an allowed extension to the real type that the file's own bytes must show. A renamed
// file (an .exe called report.pdf) fails because the detected type does not match.
// "text" means plain text with no binary content (file-type cannot sniff it).

export const FILE_TYPES = {
  pdf: { mime: "application/pdf", detected: "pdf" },
  png: { mime: "image/png", detected: "png" },
  jpg: { mime: "image/jpeg", detected: "jpg" },
  jpeg: { mime: "image/jpeg", detected: "jpg" },
  webp: { mime: "image/webp", detected: "webp" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", detected: "docx" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", detected: "xlsx" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", detected: "pptx" },
  doc: { mime: "application/msword", detected: "cfb" },
  xls: { mime: "application/vnd.ms-excel", detected: "cfb" },
  csv: { mime: "text/csv", detected: "text" },
  txt: { mime: "text/plain", detected: "text" },
};

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];

export const SCAN_STATUS = { PENDING: "PENDING", CLEAN: "CLEAN", INFECTED: "INFECTED", ERROR: "ERROR" };
export const FILE_STATUS = { ACTIVE: "ACTIVE", DELETED: "DELETED" };
export const SENSITIVITY = { NORMAL: "NORMAL", VIEW_ONLY: "VIEW_ONLY" };

export const FILE_AUDIT = {
  UPLOADED: "FILE_UPLOADED",
  REJECTED: "FILE_REJECTED",
  ACCESSED: "FILE_ACCESSED",
  DOWNLOADED: "FILE_DOWNLOADED",
  DELETED: "FILE_DELETED",
};

// Registered purposes. `permission` is checked (server-side, at the actor's campus) before anything is read.
// `viewOnlyAllowed` stays image-only until a PDF viewer without a download button is approved.
export const FILE_PURPOSES = {
  STORAGE_CHECK: {
    label: "Storage check",
    permission: "FILE.MANAGE",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx", "xlsx", "txt"],
    maxMb: 10,
    sourceModule: "settings",
    // The upload form may ask for a file to be view-only (more restrictive, so never an escalation). A real module
    // decides sensitivity itself and leaves this off.
    clientMaySetSensitivity: true,
  },
  // Files of the Doc module's documents. `permission` is what it takes to open one; `uploadPermission` (when given) is
  // what it takes to upload one. A file is uploaded as DOCUMENT; when its document is saved the Doc service claims it
  // (fileService.claim), and a secure document's files move to DOCUMENT_SECURE: their own right, view-only.
  DOCUMENT: {
    label: "Document",
    permission: "DOC.DOCUMENT.VIEW",
    uploadPermission: "DOC.DOCUMENT.ADD",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx", "xlsx", "doc", "xls"],
    maxMb: 25,
    sourceModule: "doc",
    deletable: false, // a document's files are never deleted: fileService.remove refuses them
    docGate: true, // every use needs the Document one-time-code unlock on the session (src/lib/auth/doc-gate.js)
  },
  DOCUMENT_SECURE: {
    label: "Secure document",
    permission: "DOC.DOCUMENT.SECURE",
    uploadPermission: "DOC.DOCUMENT.ADD",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx", "xlsx", "doc", "xls"],
    maxMb: 25,
    sourceModule: "doc",
    deletable: false,
    docGate: true,
    fileOtp: true, // each open needs a fresh one-time code for this file (docStepUpService.consumeFileCode)
  },
  // The employee profile (Plan 4). A file is uploaded under its purpose, then the profile document service claims it for the
  // person (source module PERSON, source id = person id). Nothing here is ever deleted; "Remove" only hides the profile row.
  // The scanned signature of an approver (approval workflow). Uploaded by an administrator, claimed by the signature service.
  APPROVAL_SIGNATURE: {
    label: "Approval signature",
    permission: "APPROVAL_SIGNATURE.VIEW",
    uploadPermission: "APPROVAL_SIGNATURE.EDIT",
    extensions: ["png", "jpg", "jpeg", "webp"],
    maxMb: 2,
    sourceModule: "approval",
    deletable: false,
  },
  PROFILE_PHOTO: {
    label: "Profile photo",
    permission: "HR.PROFILE.VIEW",
    uploadPermission: "HR.PROFILE.EDIT",
    extensions: ["png", "jpg", "jpeg", "webp"],
    maxMb: 5,
    sourceModule: "PERSON",
    deletable: false,
  },
  PROFILE_DOCUMENT: {
    label: "Profile document",
    permission: "HR.PROFILE.DOCUMENT",
    uploadPermission: "HR.PROFILE.DOCUMENT",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx"],
    maxMb: 25,
    sourceModule: "PERSON",
    deletable: false,
  },
  // A patient's documents (ID proof, address proof, referral letter, reports; migration 0104). Uploaded first (also while the patient is still
  // being registered), then claimed by the patient service for the patient (source module PATIENT). Never deleted: "Remove" only hides the row.
  PATIENT_DOCUMENT: {
    label: "Patient document",
    permission: "PATIENT.DOCUMENT.VIEW",
    uploadPermission: "PATIENT.DOCUMENT.ADD",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"],
    maxMb: 10,
    sourceModule: "PATIENT",
    deletable: false,
  },
  // ID proofs (Aadhaar card, passport...): the sensitive-data right AND the user's own switch (requiresSensitiveAccess, enforced
  // by the file engine itself because the generic upload and access routes call it directly), and view-only: no download.
  PROFILE_ID_DOCUMENT: {
    label: "Profile ID proof",
    permission: "HR.SENSITIVE.VIEW",
    uploadPermission: "HR.PROFILE.DOCUMENT",
    extensions: ["pdf", "png", "jpg", "jpeg", "webp"], // view-only needs a previewable type, so no docx
    maxMb: 25,
    sourceModule: "PERSON",
    deletable: false,
    requiresSensitiveAccess: true,
    alsoRequires: "HR.PROFILE.DOCUMENT", // opening needs the profile Document right too (the generic access route must not skip it)
    forceViewOnly: true, // view-only from the moment of upload, not only once attached to a person
  },
};

export const DEFAULT_MAX_UPLOAD_MB = 25;

// Options an administrator sets in Settings -> File storage (table file_settings). Global value uses purpose "*";
// a module may add its own row with its purpose code to override it.
export const GLOBAL_PURPOSE = "*";
export const FILE_ACTIONS = ["view", "download", "delete"];
export const ACTION_LABEL = { view: "Viewing", download: "Downloading", delete: "Deleting" };
export const STORAGE_DRIVERS = ["sftp", "local"];
export const SETTING_KEYS = {
  view: "view.enabled",
  download: "download.enabled",
  delete: "delete.enabled",
  driver: "storage.driver",
  sftpHost: "storage.sftp_host",
  sftpPort: "storage.sftp_port",
  sftpBaseDir: "storage.sftp_base_dir",
  localDir: "storage.local_dir",
};
export const FILE_AUDIT_SETTINGS = "FILE_SETTINGS_CHANGED";
