import { nameTokens } from "./patient-normalize.js";

// Turns what was typed in the one search box into what the repository searches by (plan section 5.2):
//   a UHID            letters then digits, e.g. UH0000123         -> exact match
//   only digits       up to 9, e.g. 10 or 000010            -> the number part of a UHID (UHID000010), and, from 4 digits, the start of a mobile number
//   a mobile number   4 or more digits (spaces, +91, dashes ok)    -> match on the start of the number
//   a name            words of at least 3 characters each          -> every word is a prefix, all must match
// The text must be specific enough to keep the search bounded: a bare 1 or 2 letter word is refused with a message.

export const MIN_NAME_WORD = 3;
export const MIN_MOBILE_DIGITS = 4;

export function parseSearchText(text) {
  const q = String(text ?? "").trim();
  if (q === "") return { kind: "NONE" };

  if (/^[A-Za-z]{1,6}\d{3,}$/.test(q)) return { kind: "UHID", uhid: q.toUpperCase() };

  // Only digits: the desk may type just the number of a UHID (10 finds UHID000010), so it is a UHID number and, from 4 digits, also a mobile prefix.
  if (/^\d{1,9}$/.test(q)) {
    const uhidNumber = String(Number(q));
    const digits = q.startsWith("0") && q.length > 1 ? q.slice(1) : q;
    return { kind: "NUMBER", uhidNumber, mobilePrefix: digits.length >= MIN_MOBILE_DIGITS ? digits : null };
  }

  if (/^[+\d][\d\s\-()]*$/.test(q)) {
    let digits = q.replace(/\D/g, "");
    if (digits.startsWith("91") && digits.length > 10) digits = digits.slice(2);
    else if (digits.startsWith("0") && digits.length > 1) digits = digits.slice(1);
    if (digits.length < MIN_MOBILE_DIGITS) return { kind: "TOO_SHORT", message: `Type at least ${MIN_MOBILE_DIGITS} digits of the mobile number.` };
    return { kind: "MOBILE", mobilePrefix: digits.slice(0, 10) };
  }

  const tokens = nameTokens(q);
  if (tokens.length === 0 || tokens.some((t) => t.length < MIN_NAME_WORD)) {
    return { kind: "TOO_SHORT", message: `Type at least ${MIN_NAME_WORD} letters of each word of the name.` };
  }
  return { kind: "NAME", nameTokens: tokens.slice(0, 5) };
}
