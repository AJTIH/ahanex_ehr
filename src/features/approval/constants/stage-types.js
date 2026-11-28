// The three kinds of stage (owner, 2026-11-24). `outcomes` are what a person may record on that kind of stage.
export const STAGE_TYPES = {
  APPROVAL: { code: "APPROVAL", label: "Approval", outcomes: ["APPROVED", "REJECTED", "RETURNED"], description: "Approve, reject or return. A reject ends the request." },
  REVIEW: { code: "REVIEW", label: "Review", outcomes: ["REVIEWED", "RETURNED"], description: "Read and record as reviewed, or return for correction. Never rejects." },
  ACKNOWLEDGEMENT: { code: "ACKNOWLEDGEMENT", label: "Acknowledgement", outcomes: ["ACKNOWLEDGED"], description: "Only confirm that it has been seen." },
};

export const STAGE_TYPE_CODES = Object.keys(STAGE_TYPES);

// The outcome that moves a stage forward, per stage type.
export const FORWARD_OUTCOME = { APPROVAL: "APPROVED", REVIEW: "REVIEWED", ACKNOWLEDGEMENT: "ACKNOWLEDGED" };

export const outcomesFor = (stageType) => STAGE_TYPES[stageType]?.outcomes ?? [];
