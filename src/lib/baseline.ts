/** Centralizes the "prior snapshot" fallback string used when no reference date is known. */
export function baselineLabel(referenceDate: string | null | undefined, fallback = "prior snapshot"): string {
  return referenceDate ?? fallback;
}
