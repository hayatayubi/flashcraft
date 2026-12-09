import type { AppState } from './types'

export function createSeedState(): AppState {
  return {
    activeDeckId: null,
    activity: {},
    cards: [],
    dailyGoal: 20,
    decks: [],
    folders: [],
  }
}
