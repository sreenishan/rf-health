import type { Tone } from "@/components/ui/badge";
import { SPECIALTY_FIELD_TYPE_LABEL, type SpecialtyField } from "@/lib/templates/specialty-fields";

/**
 * Security and administrative events (HMIS-019): what is recorded, how each
 * kind is labelled on the Audit Log, and the rules that turn a change into
 * events. Pure data and functions with no server imports, so the rules are
 * unit tested; the writer is recordSecurityEvent in @/lib/security-log.
 *
 * Nothing here ever carries a password or a password hash: a password change
 * is recorded as the fact that it happened, by whom and for whom.
 */

export type Change = { field: string; from: string | null; to: string | null };

export type SecurityCategory = "sign_in" | "sign_in_refused" | "users" | "passwords" | "settings" | "masters";

export const SECURITY_CATEGORY_LABEL: Record<SecurityCategory, string> = {
  sign_in: "Sign-ins and sign-outs",
  sign_in_refused: "Refused sign-ins",
  users: "User accounts and roles",
  passwords: "Passwords",
  settings: "Security settings and Reset Demo",
  masters: "Masters",
};

export const SECURITY_ACTIONS = {
  "sign_in.password": { label: "Signed in with password", category: "sign_in", tone: "ok" },
  "sign_in.one_click": { label: "One-click sign-in", category: "sign_in", tone: "info" },
  "sign_in.switch": { label: "Switched user", category: "sign_in", tone: "info" },
  "sign_in.refused": { label: "Sign-in refused", category: "sign_in_refused", tone: "critical" },
  "sign_out": { label: "Signed out", category: "sign_in", tone: "neutral" },
  "user.created": { label: "Login created", category: "users", tone: "ok" },
  "user.updated": { label: "Login details changed", category: "users", tone: "info" },
  "user.role_changed": { label: "Role changed", category: "users", tone: "warn" },
  "user.disabled": { label: "Login disabled", category: "users", tone: "critical" },
  "user.enabled": { label: "Login enabled", category: "users", tone: "ok" },
  "user.password_reset": { label: "Password set by administrator", category: "passwords", tone: "warn" },
  "password.changed": { label: "Password changed", category: "passwords", tone: "info" },
  "security.demo_mode": { label: "Demo mode changed", category: "settings", tone: "warn" },
  "demo.reset": { label: "Demo data reset", category: "settings", tone: "critical" },
  "master.created": { label: "Master record added", category: "masters", tone: "info" },
  "master.updated": { label: "Master record changed", category: "masters", tone: "info" },
} as const satisfies Record<string, { label: string; category: SecurityCategory; tone: Tone }>;

export type SecurityAction = keyof typeof SECURITY_ACTIONS;

export function isSecurityAction(value: string): value is SecurityAction {
  return Object.prototype.hasOwnProperty.call(SECURITY_ACTIONS, value);
}

export function isSecurityCategory(value: string): value is SecurityCategory {
  return Object.prototype.hasOwnProperty.call(SECURITY_CATEGORY_LABEL, value);
}

/** Every action in a category, for the Audit Log's event-type filter. */
export function actionsIn(category: SecurityCategory): SecurityAction[] {
  return (Object.keys(SECURITY_ACTIONS) as SecurityAction[]).filter((a) => SECURITY_ACTIONS[a].category === category);
}

/** The masters an administrator edits, as the Audit Log names them. */
export const MASTER_LABEL: Record<string, string> = {
  hospital_profile: "Hospital profile",
  service: "Service and tariff",
  ward: "Ward",
  bed: "Bed",
  consultant: "Consultant",
  specialty: "Specialty",
  specialty_field: "Specialty clinical field",
  drug: "Drug formulary item",
  payer: "Payer",
  icd_code: "ICD-10 code",
};

/** One event to record: an action, a summary and what changed (never a password). */
export type EventDraft = { action: SecurityAction; summary: string; changes: Change[] };

/** A value as the Audit Log shows it: empty is null, true/false read Yes/No. */
export function shown(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value === true) return "Yes";
  if (value === false) return "No";
  return String(value);
}

/** Field-by-field differences between two versions, labelled for people. */
export function changedFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  labels: Record<string, string>
): Change[] {
  return Object.keys(labels)
    .filter((k) => shown(before?.[k]) !== shown(after[k]))
    .map((k) => ({ field: labels[k], from: shown(before?.[k]), to: shown(after[k]) }));
}

/* ── Logins (Masters > Users & Roles) ───────────────────────────────────── */

/** A login as the users master saves it. `consultant` is the linked consultant's name. */
export type LoginFields = {
  name: string;
  username: string | null;
  role: string;
  active: boolean;
  consultant: string | null;
};

/**
 * The events one save of a login writes: exactly one per kind of change, so
 * the Audit Log's filters find each. A new login is one "created" event. An
 * edit can be up to four: details (name, username, linked consultant), role,
 * enabled or disabled, and a password set by the administrator. A save that
 * changes nothing writes nothing. `roleLabel` turns a role key into its name.
 */
export function loginSaveEvents(
  before: LoginFields | null,
  after: LoginFields,
  opts: { passwordSet: boolean; ownAccount: boolean; roleLabel: (role: string) => string }
): EventDraft[] {
  const who = after.username ? `${after.name} (${after.username})` : after.name;
  const status = (active: boolean) => (active ? "Active" : "Disabled");
  if (!before) {
    return [
      {
        action: "user.created",
        summary: `Created login ${who} as ${opts.roleLabel(after.role)}`,
        changes: [
          { field: "Name", from: null, to: after.name },
          { field: "Username", from: null, to: after.username },
          { field: "Role", from: null, to: opts.roleLabel(after.role) },
          { field: "Status", from: null, to: status(after.active) },
          ...(after.consultant ? [{ field: "Linked consultant", from: null, to: after.consultant }] : []),
          { field: "Password", from: null, to: "Set by the administrator; to be changed at first sign-in" },
        ],
      },
    ];
  }

  const events: EventDraft[] = [];
  const details = changedFields(before, after, { name: "Name", username: "Username", consultant: "Linked consultant" });
  if (details.length > 0) {
    events.push({ action: "user.updated", summary: `Changed the details of login ${who}`, changes: details });
  }
  if (before.role !== after.role) {
    events.push({
      action: "user.role_changed",
      summary: `Changed the role of ${who} from ${opts.roleLabel(before.role)} to ${opts.roleLabel(after.role)}`,
      changes: [{ field: "Role", from: opts.roleLabel(before.role), to: opts.roleLabel(after.role) }],
    });
  }
  if (before.active !== after.active) {
    events.push({
      action: after.active ? "user.enabled" : "user.disabled",
      summary: after.active ? `Enabled login ${who}` : `Disabled login ${who} and signed it out everywhere`,
      changes: [{ field: "Status", from: status(before.active), to: status(after.active) }],
    });
  }
  if (opts.passwordSet) {
    events.push({
      action: "user.password_reset",
      summary: opts.ownAccount
        ? `Set a new password for their own login ${who}`
        : `Set a new password for ${who}; it must be changed at the next sign-in, and the login was signed out everywhere`,
      changes: [
        {
          field: "Password",
          from: null,
          to: opts.ownAccount ? "Set by the administrator for their own login" : "Set by the administrator; to be changed at next sign-in",
        },
      ],
    });
  }
  return events;
}

/* ── Specialty clinical fields (Masters > Specialties) ──────────────────── */

const FIELD_LABELS = {
  label: "Label",
  type: "Type",
  unit: "Unit",
  options: "Options",
  required: "Required",
  status: "Status",
  position: "Position",
};

function fieldView(f: SpecialtyField, index: number): Record<string, unknown> {
  return {
    label: f.label,
    type: SPECIALTY_FIELD_TYPE_LABEL[f.type] ?? f.type,
    unit: f.unit ?? null,
    options: f.options?.length ? f.options.join(", ") : null,
    required: f.required,
    status: f.active ? "Active" : "Inactive",
    position: index + 1,
  };
}

/**
 * The event for one change to a specialty's clinical fields: the field added
 * (`key` null), or the field saved or moved (`key`). Null when nothing changed.
 */
export function specialtyFieldEvent(
  before: SpecialtyField[],
  after: SpecialtyField[],
  specialtyName: string,
  key: string | null
): { created: boolean; summary: string; changes: Change[] } | null {
  if (key === null) {
    const index = after.findIndex((f) => !before.some((b) => b.key === f.key));
    if (index < 0) return null;
    const added = after[index];
    return {
      created: true,
      summary: `Added clinical field "${added.label}" to ${specialtyName} notes`,
      changes: changedFields(null, fieldView(added, index), FIELD_LABELS),
    };
  }
  const was = before.findIndex((f) => f.key === key);
  const now = after.findIndex((f) => f.key === key);
  if (was < 0 || now < 0) return null;
  const changes = changedFields(fieldView(before[was], was), fieldView(after[now], now), FIELD_LABELS);
  if (changes.length === 0) return null;
  const moved = changes.every((c) => c.field === FIELD_LABELS.position);
  return {
    created: false,
    summary: `${moved ? "Moved" : "Changed"} clinical field "${after[now].label}" on ${specialtyName} notes`,
    changes,
  };
}

/* ── Requests ────────────────────────────────────────────────────────────── */

/**
 * The client address from an X-Forwarded-For value: its first entry, kept only
 * when it looks like an IPv4 or IPv6 address. As reported by the platform; a
 * client that reaches the server directly can put anything there.
 */
export function clientAddress(forwardedFor: string | null | undefined, realIp?: string | null): string | null {
  const candidates = [forwardedFor?.split(",")[0], realIp];
  for (const raw of candidates) {
    const value = raw?.trim();
    if (value && /^[0-9a-fA-F:.]{2,45}$/.test(value)) return value;
  }
  return null;
}

/** The browser as it described itself, cut to a length worth keeping. */
export function clientAgent(userAgent: string | null | undefined): string | null {
  const value = userAgent?.trim();
  return value ? value.slice(0, 300) : null;
}
