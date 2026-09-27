/**
 * Demo sign-in credentials. Every seeded login gets a username (below) and
 * this password, so the app can be shown with demo mode switched off.
 * Change it here, or per user in Masters → Users & Roles.
 */
export const DEMO_PASSWORD = "RFHealth@2026";

/** "Dr. Ramesh Varma" → "ramesh"; the administrator is always "admin". */
export function usernameFor(name: string, role: string): string {
  if (role === "admin") return "admin";
  return name
    .replace(/^(Dr|Sr)\.\s+/, "")
    .split(/\s+/)[0]
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}
