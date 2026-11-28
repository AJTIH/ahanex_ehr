// Offline deny-list of very common passwords (no external API). Compared after lower-casing and
// stripping trailing digits/symbols, so "Password123456" and "qwerty99!" are caught too.
export const COMMON_PASSWORDS = new Set([
  "password", "passw0rd", "p4ssword", "letmein", "welcome", "admin", "administrator", "root", "login",
  "qwerty", "qwertyuiop", "qwertyuiopasdfghjkl", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "azerty",
  "1q2w3e4r", "1qaz2wsx", "iloveyou", "monkey", "dragon", "football", "baseball", "basketball", "soccer",
  "master", "sunshine", "princess", "shadow", "superman", "batman", "trustno", "freedom", "whatever",
  "starwars", "hello", "helloworld", "abc", "abcdef", "abcdefgh", "abcdefghijkl", "abc123", "access",
  "mustang", "michael", "jennifer", "jordan", "harley", "ranger", "buster", "thomas", "tigger", "robert",
  "hunter", "ginger", "killer", "pepper", "summer", "winter", "spring", "autumn", "secret", "changeme",
  "default", "guest", "test", "testing", "temp", "temporary", "user", "chams", "medicity", "travancore",
  "travancoremedicity", "hospital", "campus", "company", "computer", "internet", "cheese",
  "banana", "orange", "flower", "silver", "golden", "diamond", "welcome1", "pass", "pass word", "mypassword",
  "newpassword", "oldpassword", "123456789", "1234567890", "111111", "000000", "aaaaaa", "aaaaaaaaaaaa",
]);

export function isCommonPassword(password) {
  const normalised = password.toLowerCase().replace(/[\d\W_]+$/u, "");
  return COMMON_PASSWORDS.has(normalised) || COMMON_PASSWORDS.has(password.toLowerCase());
}
