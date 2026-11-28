import { randomBytes } from "node:crypto";

// Storage keys are generated from random bytes — never from user input — and every driver validates them, so a
// key can never point outside the storage folder. Shape: YYYY/MM/<32 hex>.bin (the date only spreads the folders).

export const STORAGE_KEY_PATTERN = /^\d{4}\/\d{2}\/[a-f0-9]{32}\.bin$/;

export function newStorageKey(now = new Date()) {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}/${month}/${randomBytes(16).toString("hex")}.bin`;
}

export function assertStorageKey(key) {
  if (!STORAGE_KEY_PATTERN.test(String(key))) throw new Error("Invalid storage key.");
  return key;
}
