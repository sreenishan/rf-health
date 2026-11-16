/**
 * What the booking form (Book Appointment) starts with chosen: the consultant
 * (step 2) and the slot (step 3). Pure: the page passes in what it read, so the
 * rules can be checked without a server or a database
 * (tests/booking-choice.spec.ts).
 *
 * Consultant first, department second: a chosen consultant already names the
 * clinic, and picking a department resets to its first consultant. A
 * consultant who practises several specialties (0020) is passed once per
 * specialty, primary first: `?consultantId=` with `?department=` picks that
 * specialty's entry, and without it the primary. A
 * consultant whose specialty is not bookable (inactive, or missing from the
 * Specialties master) is never chosen; bookAppointment refuses them too.
 *
 * Booking a follow-up whose recommending consultant is not bookable: nobody is
 * chosen in their place, and no slot either. The form says who recommended it
 * and why they cannot be booked, a department link lists its consultants
 * without choosing one, and the clerk picks the consultant and the slot
 * deliberately.
 */
export type ConsultantChoice<C> = {
  /** The department whose consultants are listed, if any. */
  dept: string | undefined;
  /** The consultant the form books with, if one is chosen. */
  chosen: C | undefined;
  /** Booking a follow-up whose recommending consultant cannot be booked. */
  followUpUnbookable: boolean;
};

export function chooseConsultant<C extends { id: number; department: string }>(input: {
  /** Every consultant. */
  doctors: C[];
  /** The specialties offered for booking (`bookableSpecialties`). */
  departments: string[];
  /** `?consultantId=`, as given. */
  consultantId?: string;
  /** `?department=`, as given. */
  department?: string;
  /** The recommending consultant of the follow-up being booked, while it still needs booking. */
  followUpConsultantId?: number;
}): ConsultantChoice<C> {
  const { doctors, departments } = input;
  const bookable = (c: C) => departments.includes(c.department);

  const isAsked = (c: C) => String(c.id) === (input.consultantId ?? "") && bookable(c);
  const byId =
    doctors.find((c) => isAsked(c) && c.department === input.department) ?? doctors.find(isAsked);
  const recommender =
    input.followUpConsultantId === undefined ? undefined : doctors.find((c) => c.id === input.followUpConsultantId);
  const followUpUnbookable = input.followUpConsultantId !== undefined && !(recommender && bookable(recommender));
  const asked = departments.find((d) => d === input.department);

  if (byId) return { dept: byId.department, chosen: byId, followUpUnbookable };
  if (followUpUnbookable) return { dept: asked, chosen: undefined, followUpUnbookable };

  const dept = asked ?? departments[0];
  return { dept, chosen: doctors.find((c) => c.department === dept), followUpUnbookable };
}

/**
 * The slot the form starts on. A slot asked for by name (a cell on the day
 * grid) is chosen only while it is free; when it is not, it is reported as
 * `unavailable` and no other slot is chosen in its place. Nor after a refused
 * booking, nor for a follow-up whose own consultant cannot be booked (the clerk
 * chooses). Otherwise the first free slot. Nothing without a consultant.
 */
export function chooseSlot(input: {
  /** A consultant is chosen (their free slots are `free`). */
  consultantChosen: boolean;
  /** The chosen consultant's free slots on the day, in order. */
  free: string[];
  /** `?slot=`, when it names a slot. */
  requested?: string;
  /** Back from a refused booking (the slot was taken, or its time passed). */
  refused: boolean;
  followUpUnbookable: boolean;
}): { wanted?: string; unavailable?: string; preselected?: string } {
  if (!input.consultantChosen) return {};
  const { requested } = input;
  const wanted = requested && input.free.includes(requested) ? requested : undefined;
  const unavailable = requested && !wanted ? requested : undefined;
  const preselected = wanted ?? (input.refused || unavailable || input.followUpUnbookable ? undefined : input.free[0]);
  return { wanted, unavailable, preselected };
}
