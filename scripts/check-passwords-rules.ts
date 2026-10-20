/**
 * The decisions scripts/check-passwords.ts makes, and its hidden prompt, with
 * no database, so what its exit code tells a deployment gate is unit tested
 * (tests/check-passwords.spec.ts).
 *
 * Only exit 0 with the line "Logins that still sign in with this password:
 * 0." means no login matches. Every other code means a login matched (1) or
 * nothing was checked (2, 3, 4).
 */
import readline from "node:readline";

export const CHECK_EXIT = {
  /** Checked: no login signs in with the password. */
  noneMatch: 0,
  /** Checked: at least one login does, each listed. */
  matched: 1,
  /** No password to look for (none typed, the input closed, or a prompt refused): nothing checked. */
  nothingChecked: 2,
  /** The connection or the query failed: nothing checked. */
  queryFailed: 3,
  /** The check could not start (its modules would not load, or which database it would read is in doubt): nothing checked. */
  setupFailed: 4,
} as const;

export const NOTHING_GIVEN = "No password given. Nothing checked.";

export const NOT_A_TERMINAL =
  "Not asking for the password here: this input is not a terminal, so what is typed could be shown on screen, or never arrive. " +
  "Set HMS_CHECK_PASSWORD for this one command instead (see the README, Signing in). Nothing checked.";

export type PasswordSource =
  | { kind: "environment"; password: string }
  | { kind: "prompt" }
  | { kind: "refused"; exit: typeof CHECK_EXIT.nothingChecked; message: string };

/**
 * Where the password to look for comes from: HMS_CHECK_PASSWORD when it is
 * set, otherwise a hidden prompt, and the prompt only at a terminal. A pipe
 * (Git Bash's mintty, a CI job, input redirected or closed) is refused before
 * anything is asked: the terminal itself may echo what is typed there, and a
 * closed input never answers.
 */
export function passwordSource(fromEnvironment: string | undefined, stdinIsTerminal: boolean): PasswordSource {
  if (fromEnvironment) return { kind: "environment", password: fromEnvironment };
  if (!stdinIsTerminal) return { kind: "refused", exit: CHECK_EXIT.nothingChecked, message: NOT_A_TERMINAL };
  return { kind: "prompt" };
}

/**
 * Ask for the password without echoing it. Resolves null when the input
 * closes before an answer (Ctrl+D, or Ctrl+Z then Enter at a terminal), so a
 * closed input reads as "nothing given", never as a finished check. (Before
 * SEC-16 the question simply never answered, the process ran out of work and
 * exited 0 with nothing checked.)
 */
export function askHidden(
  question: string,
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  output: NodeJS.WritableStream = process.stdout
): Promise<string | null> {
  const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
  const out = rl as unknown as { _writeToOutput?: (s: string) => void };
  let muted = false;
  const write = out._writeToOutput?.bind(rl);
  if (write) out._writeToOutput = (s: string) => (muted ? undefined : write(s));
  return new Promise((resolve) => {
    let answered = false;
    rl.on("close", () => {
      if (answered) return;
      output.write("\n");
      resolve(null);
    });
    rl.question(question, (answer) => {
      answered = true;
      rl.close();
      output.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

/**
 * What an answer at the prompt means. `null` is the input closing before a
 * password was given (Ctrl+D, or Ctrl+Z then Enter): like an empty answer,
 * nothing is checked, and the exit code says so (never 0).
 */
export function givenPassword(
  answer: string | null
): { check: true; password: string } | { check: false; exit: typeof CHECK_EXIT.nothingChecked; message: string } {
  if (!answer) return { check: false, exit: CHECK_EXIT.nothingChecked, message: NOTHING_GIVEN };
  return { check: true, password: answer };
}

export type MatchedLogin = { username: string; role: string; active: boolean };

/**
 * What a finished check prints and its exit code: the counts, then each
 * matching login's username, role and status. It is given no hash and no
 * password, so it can print neither.
 */
export function checkReport(
  logins: number,
  withPassword: number,
  matches: readonly MatchedLogin[]
): { lines: string[]; exit: typeof CHECK_EXIT.noneMatch | typeof CHECK_EXIT.matched } {
  const lines = [
    `Logins: ${logins} (${withPassword} with a password, ${logins - withPassword} without).`,
    `Logins that still sign in with this password: ${matches.length}.`,
    ...matches.map((m) => `  ${m.username}  ${m.role}  ${m.active ? "active" : "disabled"}`),
  ];
  if (matches.length > 0) {
    lines.push("Set a new password for each in Masters, Users & Roles (the user must then change it at the next sign-in).");
  }
  return { lines, exit: matches.length > 0 ? CHECK_EXIT.matched : CHECK_EXIT.noneMatch };
}
