// Small DOM checks for component tests, so no extra matcher package is needed.
// Radix Checkbox renders a <button role="checkbox" aria-checked>, so "checked" reads aria-checked.
export const isChecked = (element) => element.getAttribute("aria-checked") === "true";
export const isDisabled = (element) => element.disabled === true || element.getAttribute("aria-disabled") === "true";
export const slotOf = (element) => element.getAttribute("data-slot");
