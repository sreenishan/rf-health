/**
 * The records tests/disposable/setup.ts writes straight into a disposable
 * schema (a state no screen can produce), and the specs that look for them
 * through the screens. Pure: no database import, so a spec can load it.
 *
 * Each is found by its mobile number, which no registration in a spec uses
 * (specs build theirs from RUN, eight digits that change every run).
 */

export type Planted = {
  name: string;
  age: number;
  sex: "M" | "F";
  phone: string;
  address: string;
};

/**
 * T5 (d4-uhid.md; D4-04 (a), (b)): a record written outside the sequence, as a
 * restore or an import writes one, at the id `nextval` hands out next and
 * carrying the previous year's UHID for that serial. Register Patient must
 * pass over the serial (its id is taken, though this year's UHID for it is
 * free), show the next one, and save with it.
 */
export const T5_PLANTED: Planted = {
  name: "Kanagavalli Duraisamy",
  age: 67,
  sex: "F",
  phone: "9443107265",
  address: "No. 11, Vadakku Ratha Veedhi, Tiruvarur 610001",
};

/**
 * CR-D1 (owner decision D-06, option A): an OPD visit advised for admission
 * whose visit has ended (its end time set, as a final bill sets it), with a
 * bed reserved for it. admitPatient must refuse it and change no bed.
 */
export const ENDED_ADVISED_PLANTED: Planted = {
  name: "Chellammal Veerappan",
  age: 71,
  sex: "F",
  phone: "9443107266",
  address: "No. 6, Kovil Street, Thirumayam, Pudukkottai 622507",
};
