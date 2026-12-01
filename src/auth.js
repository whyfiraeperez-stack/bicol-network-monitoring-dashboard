export function parseAllowedGoogleEmails(value) {
  return String(value || "")
    .split(/[;,\\s]+/)
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedGoogleEmail(email, allowlist) {
  const normalized = String(email || "").trim().toLowerCase();
  return Boolean(normalized) && parseAllowedGoogleEmails(allowlist).includes(normalized);
}
