import { toast } from "sonner";

// One place for every master's save/update/delete/error toast — same wording, icon and timing
// everywhere. Components call these instead of `toast()` directly. The <Toaster /> lives in the
// root layout, so a toast fired just before router.push() survives the navigation.

const SUCCESS_DURATION = 3000;
const WARNING_DURATION = 5000;
const ERROR_DURATION = 6000;

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// entity: lower-case singular noun ("grade", "KOR grade"); name: the record's display name, optional.
export function notifySaved({ entity, name, isEdit = false }) {
  const verb = isEdit ? "updated" : "created";
  toast.success(`${capitalize(entity)} ${verb}`, {
    description: name
      ? `"${name}" has been ${isEdit ? "updated" : "added"}.`
      : `The ${entity} has been ${isEdit ? "updated" : "added"}.`,
    duration: SUCCESS_DURATION,
  });
}

export function notifyDeleted({ entity, name, verb = "deleted" }) {
  toast.success(`${capitalize(entity)} ${verb}`, {
    description: name ? `"${name}" has been ${verb}.` : `The ${entity} has been ${verb}.`,
    duration: SUCCESS_DURATION,
  });
}

export function notifyError(title, message) {
  toast.error(title, {
    description: message ?? "Something went wrong. Try again.",
    duration: ERROR_DURATION,
  });
}

// Not wired into the master CRUD flow yet — for non-blocking "heads-up" cases (e.g. a save that
// succeeded but left something the user should know about).
export function notifyWarning(title, message) {
  toast.warning(title, { description: message, duration: WARNING_DURATION });
}

// A success toast with one button (for example a receipt saved, with "Print" next to it). onAction runs when the button is pressed.
export function notifyWithAction({ title, description, actionLabel, onAction }) {
  toast.success(title, {
    description,
    duration: WARNING_DURATION,
    action: onAction ? { label: actionLabel, onClick: onAction } : undefined,
  });
}
