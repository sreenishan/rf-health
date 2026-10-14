import { expect, test } from "@playwright/test";
import { chooseConsultant, chooseSlot } from "../src/app/(app)/appointments/_lib/booking-choice";

/**
 * What the Book Appointment form starts with chosen (`chooseConsultant`,
 * `chooseSlot`), checked without a browser: booking a follow-up whose
 * recommending consultant cannot be booked any more (their specialty was
 * deactivated) chooses nobody and no slot in their place, so the clerk picks
 * both deliberately; everything else is chosen as before. Pure functions only;
 * nothing is read from or written to the demo.
 */

const doctors = [
  { id: 1, name: "Dr. Anand Krishnan", department: "General Medicine" },
  { id: 2, name: "Dr. Kavitha Raman", department: "General Medicine" },
  { id: 3, name: "Dr. Suresh Babu", department: "Orthopaedics" },
  // Cardiology has been deactivated in the Specialties master: not offered for booking.
  { id: 4, name: "Dr. Harish Menon", department: "Cardiology" },
];
/** What `bookableSpecialties` returns: active specialties with a consultant, Cardiology left out. */
const departments = ["General Medicine", "Orthopaedics"];
const FREE = ["09:00", "09:15", "09:30"];

test("a follow-up whose consultant is bookable starts on that consultant and the first free slot, as before", () => {
  const c = chooseConsultant({ doctors, departments, consultantId: "3", followUpConsultantId: 3 });
  expect(c).toEqual({ dept: "Orthopaedics", chosen: doctors[2], followUpUnbookable: false });
  const s = chooseSlot({ consultantChosen: true, free: FREE, refused: false, followUpUnbookable: c.followUpUnbookable });
  expect(s.preselected).toBe("09:00");
});

test("a follow-up whose consultant's specialty is inactive chooses no consultant and no slot", () => {
  // The follow-up's Book link carries the recommending consultant's id.
  const c = chooseConsultant({ doctors, departments, consultantId: "4", followUpConsultantId: 4 });
  expect(c.followUpUnbookable).toBe(true);
  expect(c.chosen, "no other consultant is chosen in their place").toBeUndefined();
  expect(c.dept, "no department is chosen either").toBeUndefined();
  expect(chooseSlot({ consultantChosen: false, free: FREE, refused: false, followUpUnbookable: true })).toEqual({});
});

test("then a department lists its consultants without choosing one", () => {
  const c = chooseConsultant({ doctors, departments, department: "General Medicine", followUpConsultantId: 4 });
  expect(c).toEqual({ dept: "General Medicine", chosen: undefined, followUpUnbookable: true });
});

test("then a consultant picked by the clerk is chosen, with no slot until the clerk picks one", () => {
  const c = chooseConsultant({ doctors, departments, consultantId: "2", followUpConsultantId: 4 });
  expect(c).toEqual({ dept: "General Medicine", chosen: doctors[1], followUpUnbookable: true });
  const s = chooseSlot({ consultantChosen: true, free: FREE, refused: false, followUpUnbookable: true });
  expect(s.preselected).toBeUndefined();
  // A slot the clerk asks for by name is still taken while it is free.
  expect(
    chooseSlot({ consultantChosen: true, free: FREE, requested: "09:15", refused: false, followUpUnbookable: true }).preselected
  ).toBe("09:15");
});

test("an unbookable consultant is never chosen, even when named in the link", () => {
  const c = chooseConsultant({ doctors, departments, consultantId: "4", department: "Orthopaedics", followUpConsultantId: 4 });
  expect(c).toEqual({ dept: "Orthopaedics", chosen: undefined, followUpUnbookable: true });
  // A follow-up consultant missing from the list altogether is treated the same.
  expect(chooseConsultant({ doctors, departments, consultantId: "99", followUpConsultantId: 99 }).chosen).toBeUndefined();
});

test("a plain booking is unchanged: an unbookable consultant falls back to the first department's first consultant", () => {
  expect(chooseConsultant({ doctors, departments, consultantId: "4" })).toEqual({
    dept: "General Medicine",
    chosen: doctors[0],
    followUpUnbookable: false,
  });
  expect(chooseConsultant({ doctors, departments, department: "Orthopaedics" }).chosen).toEqual(doctors[2]);
  expect(chooseConsultant({ doctors, departments }).chosen).toEqual(doctors[0]);
});

test("slot choice is unchanged for a plain booking", () => {
  const base = { consultantChosen: true, free: FREE, refused: false, followUpUnbookable: false };
  expect(chooseSlot(base).preselected).toBe("09:00");
  expect(chooseSlot({ ...base, requested: "09:30" })).toEqual({ wanted: "09:30", unavailable: undefined, preselected: "09:30" });
  // Asked for a slot that is not free: reported, and nothing chosen in its place.
  expect(chooseSlot({ ...base, requested: "10:00" })).toEqual({ wanted: undefined, unavailable: "10:00", preselected: undefined });
  // Back from a refused booking: nothing chosen.
  expect(chooseSlot({ ...base, refused: true }).preselected).toBeUndefined();
  expect(chooseSlot({ ...base, free: [] }).preselected).toBeUndefined();
});
