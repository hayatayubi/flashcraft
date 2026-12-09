import { applyReviewResult } from './study'
import type { Card, ReviewRating } from './types'

// Five mastery levels, built from the mastery score the scheduler already keeps (0–100).
export const LEVEL_NAMES = ['New', 'Learning', 'Familiar', 'Strong', 'Mastered'] as const
export type Level = 0 | 1 | 2 | 3 | 4

export function masteryLevel(card: Pick<Card, 'mastery' | 'reviewCount'>): Level {
  if (card.reviewCount === 0) return 0
  if (card.mastery >= 85) return 4
  if (card.mastery >= 60) return 3
  if (card.mastery >= 35) return 2
  return 1
}

export function levelCounts(cards: Card[]) {
  const counts = [0, 0, 0, 0, 0]
  for (const card of cards) counts[masteryLevel(card)] += 1
  return counts
}

/** Share of cards at the top level, as a whole percentage. */
export function masteredPercent(cards: Card[]) {
  if (!cards.length) return 0
  return Math.round((cards.filter((card) => masteryLevel(card) === 4).length / cards.length) * 100)
}

/** Calendar day in the user's own time zone, e.g. 2026-12-09. */
export function localDayKey(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function shiftDay(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** Older saves have no study history yet, so rebuild a rough one from each card's last review. */
export function backfillActivity(cards: Card[]) {
  const activity: Record<string, number> = {}
  for (const card of cards) {
    if (!card.lastReviewedAt) continue
    const key = localDayKey(new Date(card.lastReviewedAt))
    activity[key] = (activity[key] ?? 0) + 1
  }
  return activity
}

export type StreakInfo = {
  best: number
  current: number
  studiedToday: boolean
  week: Array<{ done: boolean; isToday: boolean; label: string }>
}

/**
 * The streak counts days in a row with at least one card studied. Today only breaks it once the
 * day is over, so the streak shown in the morning still includes yesterday's run.
 */
export function streakInfo(activity: Record<string, number>, now = new Date()): StreakInfo {
  const studied = (date: Date) => (activity[localDayKey(date)] ?? 0) > 0
  const studiedToday = studied(now)

  let current = 0
  let cursor = studiedToday ? now : shiftDay(now, -1)
  while (studied(cursor)) {
    current += 1
    cursor = shiftDay(cursor, -1)
  }

  const days = Object.keys(activity)
    .filter((key) => activity[key] > 0)
    .sort()
  let best = 0
  let run = 0
  let previous: Date | null = null
  for (const key of days) {
    const [year, month, day] = key.split('-').map(Number)
    const date = new Date(year, month - 1, day)
    run = previous && localDayKey(shiftDay(previous, 1)) === key ? run + 1 : 1
    best = Math.max(best, run)
    previous = date
  }

  const letters = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(now, index - 6)
    return { done: studied(date), isToday: index === 6, label: letters[date.getDay()] }
  })

  return { best: Math.max(best, current), current, studiedToday, week }
}

/** "10 min", "1 day", "4 days": when a card would come back after each rating. */
export function nextReviewLabel(card: Card, rating: ReviewRating, now = new Date()) {
  const next = applyReviewResult(card, rating, now).nextReviewAt
  if (!next) return ''
  const minutes = Math.round((new Date(next).getTime() - now.getTime()) / 60000)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h`
  const days = Math.round(hours / 24)
  return days === 1 ? '1 day' : `${days} days`
}

export function timeAgo(value: string | null, now = new Date()) {
  if (!value) return 'Never'
  const date = new Date(value)
  const today = localDayKey(now)
  const key = localDayKey(date)
  if (key === today) {
    return `Today, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  }
  if (key === localDayKey(shiftDay(now, -1))) return 'Yesterday'
  const days = Math.round((now.getTime() - date.getTime()) / 86400000)
  if (days < 7) return `${days} days ago`
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** "Due now", "Tomorrow", "In 12 days": when a card is next up, for the card list. */
export function nextReviewText(value: string | null, now = new Date()) {
  if (!value) return 'Due now'
  const date = new Date(value)
  if (date.getTime() <= now.getTime()) return 'Due now'
  const startOfDay = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86400000)
  if (days === 0) return 'Later today'
  if (days === 1) return 'Tomorrow'
  if (days < 60) return `In ${days} days`
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
