export type Deck = {
  color: string
  createdAt: string
  dailyGoal: number
  description: string
  examDate: string | null
  folderId: string | null
  id: string
  tags: string[]
  title: string
  updatedAt: string
}

export type Folder = {
  createdAt: string
  description: string
  id: string
  parentId: string | null
  title: string
  updatedAt: string
}

export type Card = {
  back: string
  createdAt: string
  deckId: string
  ease: number
  front: string
  hint: string
  id: string
  imageUrls: string[]
  interval: number
  lapses: number
  lastReviewedAt: string | null
  mastery: number
  mnemonic: string
  nextReviewAt: string | null
  reviewCount: number
  starred: boolean
  streak: number
  tags: string[]
  updatedAt: string
}

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy'
export type StudyMode = 'flip' | 'write'
export type StudyPreset = 'due' | 'mixed' | 'new' | 'starred' | 'weak'
export type MixMode = 'all' | 'due'

export type AppState = {
  activeDeckId: string | null
  /** Cards studied per local calendar day, e.g. { '2026-12-09': 14 }. Drives the streak and daily goal. */
  activity: Record<string, number>
  cards: Card[]
  /** How many cards a day counts as hitting the goal. */
  dailyGoal: number
  decks: Deck[]
  folders: Folder[]
}

export type AuthUser = {
  createdAt: string
  email: string
  id: string
  name: string
}

