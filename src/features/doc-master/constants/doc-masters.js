// The three short classification lists of the Doc module. They have the same shape (code, name, one optional yes/no
// switch, active), so one set of files serves all three; this file is the only place that tells them apart.
// The key is the URL segment: /settings/doc/<key>. `table` and `flag.column` are fixed here and never come from a request.
export const DOC_MASTERS = {
  "legal-entities": {
    key: "legal-entities",
    table: "legal_entities",
    permission: "DOC.ENTITY",
    title: "Trusts and companies",
    singular: "trust or company",
    plural: "trusts and companies",
    lead: "the owners of documents; the code is the prefix of the category code.",
    codeHelp: "Short code, 2 to 10 letters or digits. It is the prefix of the category code, for example QMT-03.",
    codePlaceholder: "QMT",
    namePlaceholder: "Quilon Medical Trust",
    flag: null,
    info: {
      whatIsIt: "A trust or company that owns documents, such as Quilon Medical Trust. It is not one of the campus organizations: one trust can own several of them.",
      whatItsFor: "Every document is filed under its owner. The owner's code is put in front of the category number, so the same category reads QMT-03 for one trust and RMT-03 for another. An owner is deactivated, not deleted, so documents that point to it keep their history.",
      example: "QMT   Quilon Medical Trust\nRMT   Royal Medical Trust",
    },
  },
  streams: {
    key: "streams",
    table: "document_streams",
    permission: "DOC.STREAM",
    title: "Streams",
    singular: "stream",
    plural: "streams",
    lead: "the area a document belongs to.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "ACADEMIC",
    namePlaceholder: "Academic",
    flag: {
      column: "is_institution_required",
      label: "Ask for the institution",
      header: "Asks for institution",
      help: "When on, the upload form also asks which institution the document is for.",
    },
    info: {
      whatIsIt: "The broad area a document belongs to: common to the trust or company, academic, hospital related or legal.",
      whatItsFor: "It is the second choice on the upload form, after the owner. A stream can ask for the institution as well; Academic does, because an academic document belongs to one college. A stream is deactivated, not deleted.",
      example: "ACADEMIC  Academic            (asks for the institution)\nHOSPITAL  Hospital related",
    },
  },
  groups: {
    key: "groups",
    table: "document_groups",
    permission: "DOC.GROUP",
    title: "Groups",
    singular: "group",
    plural: "groups",
    lead: "the group decides whether a document needs validity dates.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "RENEWAL",
    namePlaceholder: "Renewal documents",
    flag: {
      column: "is_validity_required",
      label: "Validity dates required",
      header: "Validity dates",
      help: "When on, a document of this group must have a valid-from and a valid-to date.",
    },
    info: {
      whatIsIt: "How long a document stays good: it must be renewed, it is permanent, or it is needed only now and then.",
      whatItsFor: "The group decides whether the upload form asks for validity dates. Renewal documents need them, so that a renewal reminder can be raised later; permanent and occasional documents do not. A group is deactivated, not deleted.",
      example: "RENEWAL    Renewal documents    (validity dates required)\nPERMANENT  Permanent documents",
    },
  },
};

export function getDocMaster(key) {
  return Object.hasOwn(DOC_MASTERS, key) ? DOC_MASTERS[key] : null;
}

export const docMasterPath = (master) => `/settings/doc/${master.key}`;
