import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export type Competition = "liga" | "futsal" | "futsal_femenino"

export const COMPETITION_STORAGE_KEY = "liga9j_active_competition"
export const COMPETITION_CHANGE_EVENT = "liga9j:competition-change"

// Para separar el femenino del prode en el futuro, sacá "futsal_femenino" de este array.
export const PRODE_COMPETITIONS: Record<"liga" | "futsal", Competition[]> = {
  liga: ["liga"],
  futsal: ["futsal", "futsal_femenino"],
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function isCompetition(value: string | null | undefined): value is Competition {
  return value === "liga" || value === "futsal" || value === "futsal_femenino"
}

export function getStoredCompetition(fallback: Competition = "liga"): Competition {
  if (typeof window === "undefined") return fallback
  const saved = window.localStorage.getItem(COMPETITION_STORAGE_KEY)
  return isCompetition(saved) ? saved : fallback
}

export function setStoredCompetition(competition: Competition) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(COMPETITION_STORAGE_KEY, competition)
  window.dispatchEvent(new CustomEvent<Competition>(COMPETITION_CHANGE_EVENT, { detail: competition }))
}

export function getProdeCompetitions(competition: Competition): Competition[] {
  if (competition === "liga") return PRODE_COMPETITIONS.liga
  return PRODE_COMPETITIONS.futsal
}

export function calculateProdePoints(
  pred_home: number,
  pred_away: number,
  real_home: number,
  real_away: number
) {
  if (real_home === null || real_away === null) return 0
  if (pred_home === real_home && pred_away === real_away) return 6
  const pred_diff = pred_home - pred_away
  const real_diff = real_home - real_away
  if (
    (pred_diff > 0 && real_diff > 0) ||
    (pred_diff < 0 && real_diff < 0) ||
    (pred_diff === 0 && real_diff === 0)
  ) {
    return 3
  }
  return 0
}

export function getTeamBadgeUrl(
  badge: string | null | undefined,
  competition: Competition = "liga",
  variant: "mono" | "color" = "mono"
) {
  if (!badge) return null
  if (badge.startsWith("/")) return badge

  if (competition === "futsal" || competition === "futsal_femenino") {
    const cleanFile = badge.endsWith(".png") || badge.endsWith(".svg") ? badge : `${badge}.png`
    return variant === "color"
      ? `/assets/futsal/escudos_color/${cleanFile}`
      : `/assets/futsal/escudos_monocromaticos/${cleanFile}`
  }

  return variant === "color"
    ? `/assets/escudos_color/${badge}`
    : `/assets/escudos_monocromaticos/${badge}`
}
