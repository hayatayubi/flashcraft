import { startTransition, useEffect, useEffectEvent, useRef, useState } from 'react'
import './App.css'
import { checkAnswer, type AnswerCheck, type DiffPart } from './answer'
import {
  fetchHealth,
  fetchRemoteState,
  getSession,
  saveRemoteState,
  uploadImage,
} from './api'
import {
  childDecks,
  childFolders,
  folderOptions,
  folderPath,
  repairFolders,
  subtreeDecks,
  subtreeFolderIds,
} from './folders'
import { createSeedState } from './seed'
import {
  LEVEL_NAMES,
  backfillActivity,
  levelCounts,
  localDayKey,
  masteredPercent,
  masteryLevel,
  nextReviewLabel,
  nextReviewText,
  streakInfo,
  timeAgo,
  type Level,
} from './progress'
import { applyReviewResult, buildMixQueue, buildStudyQueue, isDue } from './study'
import type { AppState, AuthUser, Card, Deck, Folder, MixMode, ReviewRating } from './types'

const STORAGE_KEY = 'flashcraft-local-state-v3'
const THEME_STORAGE_KEY = 'flashcraft-theme'

type ThemeId = 'pink' | 'blue' | 'green' | 'red' | 'white'

// Themes only change the accent colour; the rest of the app stays the same.
const THEMES: Array<{ accent: string; id: ThemeId; name: string }> = [
  { accent: '#c43f7e', id: 'pink', name: 'Blossom' },
  { accent: '#2f6bd1', id: 'blue', name: 'Tide' },
  { accent: '#1d8659', id: 'green', name: 'Sprout' },
  { accent: '#c4412f', id: 'red', name: 'Ember' },
  { accent: '#4f5560', id: 'white', name: 'Graphite' },
]

const GOAL_OPTIONS = [10, 20, 30, 50]

function loadTheme(): ThemeId {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    if (stored && THEMES.some((t) => t.id === stored)) return stored as ThemeId
  } catch {
    // Storage can be unavailable; fall back to the default theme.
  }
  return 'pink'
}

type Screen = 'deck' | 'decks' | 'due' | 'folder' | 'settings' | 'study'
type SyncStatus = 'error' | 'idle' | 'saved' | 'saving'

type DeckDraft = {
  description: string
  folderId: string | null
  title: string
}

type FolderDraft = {
  description: string
  parentId: string | null
  title: string
}

type CardDraft = {
  back: string
  front: string
  imageUrls: string[]
}

type SessionStats = {
  again: number
  easy: number
  good: number
  hard: number
  reviewed: number
}

type SessionInfo = {
  bestRun: number
  firstTry: Record<string, ReviewRating>
  goalMetBefore: boolean
  lastReviewAt: number
  shaky: string[]
  startLevels: Record<string, Level>
  startedAt: number
  studiedTodayBefore: boolean
}

function emptySessionInfo(): SessionInfo {
  return {
    bestRun: 0,
    firstTry: {},
    goalMetBefore: false,
    lastReviewAt: 0,
    shaky: [],
    startLevels: {},
    startedAt: 0,
    studiedTodayBefore: false,
  }
}

type StudyContext = {
  deckIds: string[]
  kind: 'deck' | 'mix'
  mixMode: MixMode
  returnTo: { id: string | null; screen: 'deck' | 'decks' | 'due' | 'folder' }
  title: string
}

type ToastState = {
  actionLabel?: string
  id: number
  message: string
  onAction?: () => void
  tone: 'error' | 'info' | 'success'
  duration?: number
}

function emptyDeckDraft(folderId: string | null = null): DeckDraft {
  return {
    description: '',
    folderId,
    title: '',
  }
}

function emptyFolderDraft(parentId: string | null = null): FolderDraft {
  return {
    description: '',
    parentId,
    title: '',
  }
}

function emptyCardDraft(): CardDraft {
  return {
    back: '',
    front: '',
    imageUrls: [],
  }
}

function emptySessionStats(): SessionStats {
  return {
    again: 0,
    easy: 0,
    good: 0,
    hard: 0,
    reviewed: 0,
  }
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function normalizeCard(card: Partial<Card> & { id: string; deckId: string; front: string; back: string }): Card {
  const legacyImageUrl = 'imageUrl' in card && typeof card.imageUrl === 'string' ? card.imageUrl : null
  const imageUrls = Array.isArray(card.imageUrls)
    ? card.imageUrls.filter((value): value is string => typeof value === 'string' && Boolean(value))
    : legacyImageUrl
      ? [legacyImageUrl]
      : []

  return {
    back: card.back,
    createdAt: card.createdAt ?? new Date().toISOString(),
    deckId: card.deckId,
    ease: card.ease ?? 2.3,
    front: card.front,
    hint: card.hint ?? '',
    id: card.id,
    imageUrls,
    interval: card.interval ?? 0,
    lapses: card.lapses ?? 0,
    lastReviewedAt: card.lastReviewedAt ?? null,
    mastery: card.mastery ?? 20,
    mnemonic: card.mnemonic ?? '',
    nextReviewAt: card.nextReviewAt ?? null,
    reviewCount: card.reviewCount ?? 0,
    starred: card.starred ?? false,
    streak: card.streak ?? 0,
    tags: Array.isArray(card.tags) ? card.tags : [],
    updatedAt: card.updatedAt ?? new Date().toISOString(),
  }
}

/** Fills in anything older saves are missing (e.g. folders) so the rest of the app can rely on it. */
function normalizeState(raw: Partial<AppState>): AppState {
  const folders = repairFolders(
    (Array.isArray(raw.folders) ? raw.folders : []).map((folder) => ({
      createdAt: folder.createdAt ?? new Date().toISOString(),
      description: folder.description ?? '',
      id: folder.id,
      parentId: typeof folder.parentId === 'string' ? folder.parentId : null,
      title: folder.title ?? 'Untitled folder',
      updatedAt: folder.updatedAt ?? new Date().toISOString(),
    })),
  )
  const folderIds = new Set(folders.map((folder) => folder.id))
  const decks = (Array.isArray(raw.decks) ? raw.decks : []).map((deck) => ({
    ...deck,
    folderId: typeof deck.folderId === 'string' && folderIds.has(deck.folderId) ? deck.folderId : null,
  }))
  const cards = (
    (Array.isArray(raw.cards) ? raw.cards : []) as Array<
      Partial<Card> & { id: string; deckId: string; front: string; back: string }
    >
  ).map(normalizeCard)

  return {
    activeDeckId: typeof raw.activeDeckId === 'string' ? raw.activeDeckId : null,
    activity: raw.activity && typeof raw.activity === 'object' ? raw.activity : backfillActivity(cards),
    cards,
    dailyGoal: typeof raw.dailyGoal === 'number' && raw.dailyGoal > 0 ? raw.dailyGoal : 20,
    decks,
    folders,
  }
}

function loadLocalState(): AppState {
  if (typeof window === 'undefined') {
    return createSeedState()
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return createSeedState()

    const parsed = JSON.parse(raw) as Partial<AppState>
    if (!Array.isArray(parsed.decks) || !Array.isArray(parsed.cards)) {
      return createSeedState()
    }

    return normalizeState(parsed)
  } catch {
    return createSeedState()
  }
}

/**
 * Older versions stored pictures inside the deck data, which could push saves past the size limit.
 * Move any of those into separate picture files. Pictures that fail to move are left as they were.
 */
async function moveInlineImages(state: AppState) {
  let changed = false
  const cards = await Promise.all(
    state.cards.map(async (card) => {
      if (!card.imageUrls.some((url) => url.startsWith('data:'))) return card
      const imageUrls = await Promise.all(
        card.imageUrls.map(async (url) => {
          if (!url.startsWith('data:')) return url
          try {
            const blob = await (await fetch(url)).blob()
            const saved = await uploadImage(blob)
            changed = true
            return saved
          } catch {
            return url
          }
        }),
      )
      return { ...card, imageUrls }
    }),
  )
  return { changed, state: { ...state, cards } }
}

function DiffText({ parts, mark }: { mark: 'extra' | 'missing'; parts: DiffPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.kind === mark ? (
          <span key={index} className={mark === 'missing' ? 'diff-ins' : 'diff-del'}>
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  )
}

function Sheet({ children, onClose, wide = false }: { children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={wide ? 'sheet wide' : 'sheet'} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  )
}

function App() {
  const initialState = loadLocalState()
  const cardImageRef = useRef<HTMLInputElement | null>(null)
  const hasHydratedAccountRef = useRef(false)

  const [decks, setDecks] = useState<Deck[]>(initialState.decks)
  const [cards, setCards] = useState<Card[]>(initialState.cards)
  const [folders, setFolders] = useState<Folder[]>(initialState.folders)
  const [activeDeckId, setActiveDeckId] = useState<string | null>(initialState.activeDeckId)
  const [activity, setActivity] = useState<Record<string, number>>(initialState.activity)
  const [dailyGoal, setDailyGoal] = useState(initialState.dailyGoal)
  const [expandedFolders, setExpandedFolders] = useState<string[]>([])
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [screen, setScreen] = useState<Screen>('decks')

  const [loaded, setLoaded] = useState(false)
  const [sessionReady, setSessionReady] = useState(false)
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null)
  const [loadError, setLoadError] = useState('')
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle')
  const [theme, setTheme] = useState<ThemeId>(() => loadTheme())

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Storage can be unavailable; the theme still applies for this session.
    }
  }, [theme])

  const [deckDraft, setDeckDraft] = useState<DeckDraft>(emptyDeckDraft())
  const [deckEditorId, setDeckEditorId] = useState<string | null>(null)
  const [deckComposerOpen, setDeckComposerOpen] = useState(false)

  const [folderDraft, setFolderDraft] = useState<FolderDraft>(emptyFolderDraft())
  const [folderEditorId, setFolderEditorId] = useState<string | null>(null)
  const [folderComposerOpen, setFolderComposerOpen] = useState(false)

  const [selection, setSelection] = useState<string[]>([])
  const [mixMode, setMixMode] = useState<MixMode>('all')

  const [cardDraft, setCardDraft] = useState<CardDraft>(emptyCardDraft())
  const [cardEditorId, setCardEditorId] = useState<string | null>(null)
  const [cardComposerOpen, setCardComposerOpen] = useState(false)
  const [cardImagesBusy, setCardImagesBusy] = useState(false)
  const [cardSearch, setCardSearch] = useState('')
  const [previewCardId, setPreviewCardId] = useState<string | null>(null)
  const [previewRevealed, setPreviewRevealed] = useState(false)

  const [studyContext, setStudyContext] = useState<StudyContext | null>(null)
  const [studyQueue, setStudyQueue] = useState<string[]>([])
  const [studyIndex, setStudyIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [sessionStats, setSessionStats] = useState<SessionStats>(emptySessionStats())
  const [typedAnswer, setTypedAnswer] = useState('')
  const [answerCheck, setAnswerCheck] = useState<AnswerCheck | null>(null)
  const [sessionInfo, setSessionInfo] = useState<SessionInfo>(emptySessionInfo())
  const [leaving, setLeaving] = useState<'back' | 'done' | null>(null)
  const [run, setRun] = useState(0)
  const [levelUpKey, setLevelUpKey] = useState(0)
  const [doneBump, setDoneBump] = useState(0)
  const [stageWidth, setStageWidth] = useState(1000)
  const stageRef = useRef<HTMLDivElement | null>(null)

  const [toast, setToast] = useState<ToastState | null>(null)

  const activeDeck =
    activeDeckId === null ? null : decks.find((deck) => deck.id === activeDeckId) ?? decks[0] ?? null
  const activeFolder = activeFolderId ? folders.find((folder) => folder.id === activeFolderId) ?? null : null
  const deckCards = activeDeck ? cards.filter((card) => card.deckId === activeDeck.id) : []
  const filteredDeckCards = (() => {
    const query = cardSearch.trim().toLowerCase()
    const sorted = [...deckCards].sort((left, right) => {
      if (isDue(left) !== isDue(right)) return Number(isDue(right)) - Number(isDue(left))
      return left.front.localeCompare(right.front)
    })

    if (!query) return sorted

    return sorted.filter((card) => [card.front, card.back].join(' ').toLowerCase().includes(query))
  })()

  const currentCardId = studyQueue[studyIndex]
  const currentCard = currentCardId ? cards.find((card) => card.id === currentCardId) ?? null : null
  const currentCardDeck = currentCard ? decks.find((deck) => deck.id === currentCard.deckId) ?? null : null
  const previewCard = previewCardId ? cards.find((card) => card.id === previewCardId) ?? null : null
  const sessionComplete = studyQueue.length > 0 && !currentCard

  function pushToast(
    message: string,
    tone: ToastState['tone'] = 'success',
    options?: Pick<ToastState, 'actionLabel' | 'duration' | 'onAction'>,
  ) {
    setToast((current) => ({
      actionLabel: options?.actionLabel,
      duration: options?.duration,
      id: (current?.id ?? 0) + 1,
      message,
      onAction: options?.onAction,
      tone,
    }))
  }

  function applyAppState(state: AppState) {
    setDecks(state.decks)
    setCards(state.cards)
    setFolders(state.folders)
    setActiveDeckId(state.activeDeckId)
    setActivity(state.activity)
    setDailyGoal(state.dailyGoal)
    setDeckComposerOpen(false)
  }

  async function hydrateSignedInUser(user: AuthUser) {
    setSessionUser(user)
    setSessionReady(false)
    setLoadError('')

    const localState = loadLocalState()
    const remote = await fetchRemoteState()
    const loaded = remote.state ? normalizeState(remote.state) : localState
    const { changed, state: nextState } = await moveInlineImages(loaded)
    applyAppState(nextState)

    if (!remote.state || changed) {
      await saveRemoteState(nextState)
    }

    hasHydratedAccountRef.current = true
    setSyncStatus('saved')
    setSessionReady(true)
  }

  const bootstrapSession = useEffectEvent(async () => {
    try {
      await fetchHealth()
      const session = await getSession()
      await hydrateSignedInUser(session.user)
    } catch {
      setLoadError('Flashcraft could not open its saved decks. Quit the app and open it again.')
    } finally {
      setLoaded(true)
    }
  })

  useEffect(() => {
    queueMicrotask(() => {
      void bootstrapSession()
    })
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          activeDeckId: activeDeck?.id ?? null,
          activity,
          cards,
          dailyGoal,
          decks,
          folders,
        } satisfies AppState),
      )
    } catch {
      // The browser copy is only a backup; the app's own data file is the real save.
    }
  }, [activeDeck, activity, cards, dailyGoal, decks, folders])

  useEffect(() => {
    if (!sessionUser || !sessionReady || !hasHydratedAccountRef.current) return

    setSyncStatus('saving')
    const timeout = window.setTimeout(async () => {
      try {
        await saveRemoteState({
          activeDeckId: activeDeck?.id ?? null,
          activity,
          cards,
          dailyGoal,
          decks,
          folders,
        })
        setSyncStatus('saved')
      } catch {
        setSyncStatus('error')
      }
    }, 600)

    return () => window.clearTimeout(timeout)
  }, [activeDeck, activity, cards, dailyGoal, decks, folders, sessionReady, sessionUser])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(null), toast.duration ?? 2400)
    return () => window.clearTimeout(timeout)
  }, [toast])

  useEffect(() => {
    const titleBase = 'Flashcraft'
    const nextTitle =
      screen === 'study' && studyContext
        ? `${studyContext.title} • Study • ${titleBase}`
        : screen === 'deck' && activeDeck
          ? `${activeDeck.title} • ${titleBase}`
          : screen === 'folder' && activeFolder
            ? `${activeFolder.title} • ${titleBase}`
            : screen === 'due'
              ? `Due Today • ${titleBase}`
              : screen === 'settings'
                ? `Settings • ${titleBase}`
                : `All Decks • ${titleBase}`
    document.title = nextTitle
  }, [activeDeck, activeFolder, screen, studyContext])

  // ---------- Navigation ----------

  function closeComposers() {
    setDeckComposerOpen(false)
    setDeckEditorId(null)
    setFolderComposerOpen(false)
    setFolderEditorId(null)
  }

  function goHome() {
    closeComposers()
    setSelection([])
    setScreen('decks')
  }

  function goTo(next: 'due' | 'settings') {
    closeComposers()
    setSelection([])
    setScreen(next)
  }

  function toggleFolderOpen(folderId: string) {
    setExpandedFolders((current) =>
      current.includes(folderId) ? current.filter((id) => id !== folderId) : [...current, folderId],
    )
  }

  function openFolder(folderId: string) {
    closeComposers()
    setActiveFolderId(folderId)
    setSelection([])
    setScreen('folder')
  }

  function goToFolderOrHome(folderId: string | null) {
    if (folderId && folders.some((folder) => folder.id === folderId)) openFolder(folderId)
    else goHome()
  }

  function openDeck(deckId: string) {
    closeComposers()
    setActiveDeckId(deckId)
    setSelection([])
    setScreen('deck')
    setCardComposerOpen(false)
    setCardEditorId(null)
    setCardSearch('')
  }

  // ---------- Folders ----------

  function folderStats(folderId: string) {
    const folderDecks = subtreeDecks(decks, folders, folderId)
    const deckIds = new Set(folderDecks.map((deck) => deck.id))
    const folderCards = cards.filter((card) => deckIds.has(card.deckId))
    return {
      cardCount: folderCards.length,
      deckCount: folderDecks.length,
      dueCount: folderCards.filter((card) => isDue(card)).length,
      subfolderCount: subtreeFolderIds(folders, folderId).size - 1,
    }
  }

  function openNewFolderComposer(parentId: string | null) {
    setDeckComposerOpen(false)
    setFolderEditorId(null)
    setFolderDraft(emptyFolderDraft(parentId))
    setFolderComposerOpen(true)
  }

  function openFolderEditor(folder: Folder) {
    setDeckComposerOpen(false)
    setFolderEditorId(folder.id)
    setFolderDraft({ description: folder.description, parentId: folder.parentId, title: folder.title })
    setFolderComposerOpen(true)
  }

  function handleSaveFolder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!folderDraft.title.trim()) return

    const timestamp = new Date().toISOString()
    const previous = folderEditorId ? folders.find((folder) => folder.id === folderEditorId) ?? null : null
    // Never let a folder end up inside itself.
    const parentId =
      folderEditorId && folderDraft.parentId && subtreeFolderIds(folders, folderEditorId).has(folderDraft.parentId)
        ? (previous?.parentId ?? null)
        : folderDraft.parentId

    const nextFolder: Folder = {
      createdAt: previous?.createdAt ?? timestamp,
      description: folderDraft.description.trim(),
      id: folderEditorId ?? crypto.randomUUID(),
      parentId,
      title: folderDraft.title.trim(),
      updatedAt: timestamp,
    }

    setFolders((current) =>
      folderEditorId ? current.map((folder) => (folder.id === folderEditorId ? nextFolder : folder)) : [...current, nextFolder],
    )
    setFolderComposerOpen(false)
    setFolderEditorId(null)
    pushToast(folderEditorId ? 'Folder saved.' : 'Folder created.')
    if (!folderEditorId) openFolder(nextFolder.id)
  }

  function handleDeleteFolder(folderId: string) {
    const target = folders.find((folder) => folder.id === folderId)
    if (!target) return
    const parent = target.parentId ? folders.find((folder) => folder.id === target.parentId) ?? null : null
    const confirmed = window.confirm(
      `Delete the folder "${target.title}"?\n\nIts decks and folders move up into ${parent ? `"${parent.title}"` : 'My Decks'}. No cards are deleted.`,
    )
    if (!confirmed) return

    const movedFolderIds = folders.filter((folder) => folder.parentId === folderId).map((folder) => folder.id)
    const movedDeckIds = decks.filter((deck) => deck.folderId === folderId).map((deck) => deck.id)

    setFolders((current) =>
      current
        .filter((folder) => folder.id !== folderId)
        .map((folder) => (folder.parentId === folderId ? { ...folder, parentId: target.parentId } : folder)),
    )
    setDecks((current) => current.map((deck) => (deck.folderId === folderId ? { ...deck, folderId: target.parentId } : deck)))
    closeComposers()
    if (target.parentId) {
      setActiveFolderId(target.parentId)
      setSelection([])
      setScreen('folder')
    } else {
      setScreen('decks')
    }

    pushToast('Folder deleted.', 'info', {
      actionLabel: 'Undo',
      duration: 5000,
      onAction: () => {
        setFolders((current) => [
          ...current.map((folder) => (movedFolderIds.includes(folder.id) ? { ...folder, parentId: folderId } : folder)),
          target,
        ])
        setDecks((current) => current.map((deck) => (movedDeckIds.includes(deck.id) ? { ...deck, folderId } : deck)))
        setActiveFolderId(folderId)
        setSelection([])
        setScreen('folder')
      },
    })
  }

  // ---------- Decks ----------

  function resetDeckComposer() {
    setDeckEditorId(null)
    setDeckDraft(emptyDeckDraft())
  }

  function openNewDeckComposer(folderId: string | null) {
    setFolderComposerOpen(false)
    setDeckEditorId(null)
    setDeckDraft(emptyDeckDraft(folderId))
    setDeckComposerOpen(true)
  }

  function openDeckEditor(deck: Deck) {
    setFolderComposerOpen(false)
    setDeckEditorId(deck.id)
    setDeckDraft({
      description: deck.description,
      folderId: deck.folderId,
      title: deck.title,
    })
    setDeckComposerOpen(true)
  }

  function handleSaveDeck(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!deckDraft.title.trim()) return

    const timestamp = new Date().toISOString()
    const previousDeck = deckEditorId ? decks.find((deck) => deck.id === deckEditorId) ?? null : null

    const nextDeck: Deck = {
      color: previousDeck?.color ?? '',
      createdAt: previousDeck?.createdAt ?? timestamp,
      dailyGoal: previousDeck?.dailyGoal ?? 12,
      description: deckDraft.description.trim(),
      examDate: previousDeck?.examDate ?? null,
      folderId: deckDraft.folderId,
      id: deckEditorId ?? crypto.randomUUID(),
      tags: previousDeck?.tags ?? [],
      title: deckDraft.title.trim(),
      updatedAt: timestamp,
    }

    setDecks((current) => {
      if (deckEditorId) {
        return current.map((deck) => (deck.id === deckEditorId ? nextDeck : deck))
      }
      return [nextDeck, ...current]
    })

    setActiveDeckId(nextDeck.id)
    setScreen('deck')
    setDeckComposerOpen(false)
    resetDeckComposer()
    pushToast(deckEditorId ? 'Deck saved.' : 'Deck created.')
  }

  function handleDeleteDeck(deckId: string) {
    const targetDeck = decks.find((deck) => deck.id === deckId)
    if (!targetDeck) return
    const confirmed = window.confirm(`Delete "${targetDeck.title}" and all of its cards?`)
    if (!confirmed) return

    const deletedCards = cards.filter((card) => card.deckId === deckId)
    const remainingDecks = decks.filter((deck) => deck.id !== deckId)
    setDecks(remainingDecks)
    setCards((current) => current.filter((card) => card.deckId !== deckId))
    setActiveDeckId(remainingDecks[0]?.id ?? null)
    resetDeckComposer()
    goToFolderOrHome(targetDeck.folderId)
    pushToast('Deck deleted.', 'info', {
      actionLabel: 'Undo',
      duration: 5000,
      onAction: () => {
        setDecks((current) => [targetDeck, ...current])
        setCards((current) => [...deletedCards, ...current])
        setActiveDeckId(targetDeck.id)
        setScreen('deck')
      },
    })
  }

  // ---------- Cards ----------

  function resetCardComposer() {
    setCardEditorId(null)
    setCardDraft(emptyCardDraft())
  }

  function openNewCardComposer() {
    resetCardComposer()
    setCardComposerOpen(true)
  }

  function openCardEditor(card: Card) {
    setCardEditorId(card.id)
    setCardDraft({
      back: card.back,
      front: card.front,
      imageUrls: card.imageUrls,
    })
    setCardComposerOpen(true)
  }

  function openCardPreview(card: Card) {
    setPreviewCardId(card.id)
    setPreviewRevealed(false)
  }

  function handleSaveCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeDeck || !cardDraft.front.trim() || !cardDraft.back.trim() || cardImagesBusy) return

    const timestamp = new Date().toISOString()
    const previousCard = cardEditorId ? cards.find((card) => card.id === cardEditorId) ?? null : null

    const nextCard: Card = {
      back: cardDraft.back.trim(),
      createdAt: previousCard?.createdAt ?? timestamp,
      deckId: activeDeck.id,
      ease: previousCard?.ease ?? 2.3,
      front: cardDraft.front.trim(),
      hint: previousCard?.hint ?? '',
      id: cardEditorId ?? crypto.randomUUID(),
      imageUrls: cardDraft.imageUrls,
      interval: previousCard?.interval ?? 0,
      lapses: previousCard?.lapses ?? 0,
      lastReviewedAt: previousCard?.lastReviewedAt ?? null,
      mastery: previousCard?.mastery ?? 20,
      mnemonic: previousCard?.mnemonic ?? '',
      nextReviewAt: previousCard?.nextReviewAt ?? null,
      reviewCount: previousCard?.reviewCount ?? 0,
      starred: previousCard?.starred ?? false,
      streak: previousCard?.streak ?? 0,
      tags: previousCard?.tags ?? [],
      updatedAt: timestamp,
    }

    setCards((current) => {
      if (cardEditorId) {
        return current.map((card) => (card.id === cardEditorId ? nextCard : card))
      }
      return [nextCard, ...current]
    })

    resetCardComposer()
    setCardComposerOpen(false)
    pushToast(cardEditorId ? 'Card saved.' : 'Card added.')
  }

  function handleDeleteCard(cardId: string) {
    const deletedCard = cards.find((card) => card.id === cardId)
    if (!deletedCard) return

    setCards((current) => current.filter((card) => card.id !== cardId))
    if (cardEditorId === cardId) {
      resetCardComposer()
      setCardComposerOpen(false)
    }
    pushToast('Card deleted.', 'info', {
      actionLabel: 'Undo',
      duration: 5000,
      onAction: () => {
        setCards((current) => [deletedCard, ...current])
      },
    })
  }

  async function handleCardImageChange(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files ? [...event.target.files] : []
    if (!files.length) return

    setCardImagesBusy(true)
    try {
      const urls = await Promise.all(files.map((file) => uploadImage(file)))
      setCardDraft((current) => ({
        ...current,
        imageUrls: [...current.imageUrls, ...urls],
      }))
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Could not add that picture.', 'error')
    } finally {
      setCardImagesBusy(false)
      if (cardImageRef.current) {
        cardImageRef.current.value = ''
      }
    }
  }

  function removeCardImage(indexToRemove: number) {
    setCardDraft((current) => ({
      ...current,
      imageUrls: current.imageUrls.filter((_, index) => index !== indexToRemove),
    }))
  }

  // ---------- Studying ----------

  function beginStudy(context: StudyContext, queue: string[]) {
    closeComposers()
    setSelection([])
    setStudyContext(context)
    setScreen('study')
    const startLevels: Record<string, Level> = {}
    for (const card of cards) {
      if (queue.includes(card.id)) startLevels[card.id] = masteryLevel(card)
    }
    const todayCount = activity[localDayKey()] ?? 0
    startTransition(() => {
      setStudyQueue(queue)
      setStudyIndex(0)
      setRevealed(false)
      setTypedAnswer('')
      setAnswerCheck(null)
      setSessionStats(emptySessionStats())
      setLeaving(null)
      setRun(0)
      setSessionInfo({
        ...emptySessionInfo(),
        goalMetBefore: todayCount >= dailyGoal,
        lastReviewAt: Date.now(),
        startLevels,
        startedAt: Date.now(),
        studiedTodayBefore: todayCount > 0,
      })
    })
  }

  function startStudySession(deckId: string) {
    const deck = decks.find((entry) => entry.id === deckId)
    if (!deck) return
    const dueQueue = buildStudyQueue(cards, deckId, 'due')
    const nextQueue = dueQueue.length > 0 ? dueQueue : buildStudyQueue(cards, deckId, 'mixed')

    setActiveDeckId(deckId)
    beginStudy(
      { deckIds: [deckId], kind: 'deck', mixMode: 'all', returnTo: { id: deckId, screen: 'deck' }, title: deck.title },
      nextQueue,
    )
  }

  function startMixSession(title: string, deckIds: string[], mode: MixMode, returnTo: StudyContext['returnTo']) {
    beginStudy({ deckIds, kind: 'mix', mixMode: mode, returnTo, title }, buildMixQueue(cards, deckIds, mode))
  }

  function reviewShakyCards() {
    if (!studyContext || !sessionInfo.shaky.length) return
    beginStudy({ ...studyContext, kind: 'mix', title: `${studyContext.title} · Hard cards` }, [...sessionInfo.shaky])
  }

  function restartStudy() {
    if (!studyContext) return
    if (studyContext.kind === 'deck') {
      startStudySession(studyContext.deckIds[0])
      return
    }
    beginStudy(studyContext, buildMixQueue(cards, studyContext.deckIds, studyContext.mixMode))
  }

  function leaveStudy() {
    const target = studyContext?.returnTo
    if (target?.screen === 'deck' && target.id && decks.some((deck) => deck.id === target.id)) {
      openDeck(target.id)
    } else if (target?.screen === 'folder') {
      goToFolderOrHome(target.id)
    } else if (target?.screen === 'due') {
      goTo('due')
    } else {
      goHome()
    }
  }

  function handleReview(rating: ReviewRating) {
    // Only rate a card whose answer is showing, whatever triggered this (a click, a key, or Return on a focused button).
    if (!currentCard || leaving || !(revealed || answerCheck)) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

    const reviewed = currentCard
    const updated = applyReviewResult(reviewed, rating)
    const movedUp = rating !== 'again' && masteryLevel(updated) > masteryLevel(reviewed)
    const nextRun = rating === 'good' || rating === 'easy' ? run + 1 : 0
    const today = localDayKey()

    setRun(nextRun)
    if (movedUp) setLevelUpKey((key) => key + 1)
    setActivity((current) => ({ ...current, [today]: (current[today] ?? 0) + 1 }))
    setSessionInfo((info) => ({
      ...info,
      bestRun: Math.max(info.bestRun, nextRun),
      firstTry: info.firstTry[reviewed.id] ? info.firstTry : { ...info.firstTry, [reviewed.id]: rating },
      lastReviewAt: Date.now(),
      shaky:
        (rating === 'hard' || rating === 'again') && !info.shaky.includes(reviewed.id)
          ? [...info.shaky, reviewed.id]
          : info.shaky,
    }))
    setLeaving(rating === 'again' ? 'back' : 'done')

    // Let the card finish moving to its pile before the next one is dealt.
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(
      () => {
        setCards((current) => current.map((card) => (card.id === reviewed.id ? updated : card)))
        // Cards you missed come back at the end of this session.
        if (rating === 'again') {
          setStudyQueue((queue) => [...queue, reviewed.id])
        } else {
          setDoneBump((key) => key + 1)
        }
        setSessionStats((current) => ({
          ...current,
          [rating]: current[rating] + 1,
          reviewed: current.reviewed + 1,
        }))
        setStudyIndex((current) => current + 1)
        setRevealed(false)
        setTypedAnswer('')
        setAnswerCheck(null)
        setLeaving(null)
      },
      reduceMotion ? 0 : 430,
    )
  }

  function handleCheckTypedAnswer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentCard || !typedAnswer.trim()) return
    setAnswerCheck(checkAnswer(typedAnswer, currentCard.back))
    setRevealed(true)
  }

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && previewCardId) {
      event.preventDefault()
      setPreviewCardId(null)
      return
    }

    if (event.key === 'Escape' && (deckComposerOpen || folderComposerOpen || cardComposerOpen)) {
      event.preventDefault()
      closeComposers()
      setCardComposerOpen(false)
      setCardEditorId(null)
      return
    }

    const target = event.target as HTMLElement | null
    const isTypingTarget =
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

    if (screen !== 'study' || isTypingTarget || previewCardId || leaving) return

    if (event.code === 'Space') {
      event.preventDefault()
      if (currentCard) {
        setRevealed((value) => !value)
      }
      return
    }

    const ratingsShown = revealed || answerCheck !== null
    if (!ratingsShown || !currentCard) return

    const ratings: Record<string, ReviewRating> = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' }
    const rating = ratings[event.key]
    if (rating) {
      event.preventDefault()
      handleReview(rating)
    }
  })

  useEffect(() => {
    const stage = stageRef.current
    if (screen !== 'study' || !stage) return
    const observer = new ResizeObserver(([entry]) => setStageWidth(entry.contentRect.width))
    observer.observe(stage)
    return () => observer.disconnect()
  }, [screen])

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onWindowKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // ---------- Shared pieces of UI ----------

  const todayCount = activity[localDayKey()] ?? 0
  const streak = streakInfo(activity)

  function cardsInDecks(deckIds: string[]) {
    const scope = new Set(deckIds)
    return cards.filter((card) => scope.has(card.deckId))
  }

  function lastStudied(scopeCards: Card[]) {
    let latest: string | null = null
    for (const card of scopeCards) {
      if (card.lastReviewedAt && (!latest || card.lastReviewedAt > latest)) latest = card.lastReviewedAt
    }
    return latest
  }

  function renderIcon(name: 'check' | 'clock' | 'deck' | 'folder' | 'gear' | 'stack') {
    const paths: Record<typeof name, React.ReactNode> = {
      check: <path d="M4.5 10.5l3.5 3.5 7.5-8" strokeWidth="2" />,
      clock: (
        <>
          <circle cx="10" cy="10" r="7" />
          <path d="M10 6v4.3l2.8 1.7" />
        </>
      ),
      deck: (
        <>
          <rect x="3" y="6" width="12" height="10" rx="1.6" />
          <path d="M6 3.5h9.5A1.5 1.5 0 0 1 17 5v8" />
        </>
      ),
      folder: (
        <path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.6 1.8H16a1.5 1.5 0 0 1 1.5 1.5v7.7a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z" />
      ),
      gear: (
        <>
          <circle cx="10" cy="10" r="2.6" />
          <path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" />
        </>
      ),
      stack: <path d="M3 7l7-3.5L17 7l-7 3.5z M3 10.5l7 3.5 7-3.5 M3 14l7 3.5 7-3.5" />,
    }
    return (
      <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
        {paths[name]}
      </svg>
    )
  }

  function renderWeek(fillToday: boolean) {
    return (
      <div className="week" aria-hidden="true">
        {streak.week.map((day, index) => (
          <span
            key={index}
            className={[
              day.done && !(day.isToday && fillToday) ? 'on' : '',
              day.isToday && !day.done ? 'now' : '',
              day.isToday && fillToday ? 'fill-now' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <i />
            {day.label}
          </span>
        ))}
      </div>
    )
  }

  function renderMastery(scopeCards: Card[]) {
    if (!scopeCards.length) return <div className="mastery-text">No cards</div>
    const counts = levelCounts(scopeCards)
    const percent = masteredPercent(scopeCards)
    return (
      <div>
        <div className="mbar" aria-hidden="true">
          {counts.map((count, level) =>
            count ? <span key={level} className={`m${level}`} style={{ flexGrow: count }} /> : null,
          )}
        </div>
        <div className="mastery-text">
          {percent === 100 ? (
            <span className="mastered">{renderIcon('check')}Mastered</span>
          ) : counts[0] === scopeCards.length ? (
            'New'
          ) : (
            `${percent}% mastered`
          )}
        </div>
      </div>
    )
  }

  function renderBreadcrumbs(folderId: string | null) {
    const path = folderPath(folders, folderId)
    // Deep paths show the top folder, "…", and the nearest parent, so the title always fits.
    const shown: Array<Folder | null> = path.length > 2 ? [path[0], null, path[path.length - 1]] : path
    return (
      <nav className="crumbs" aria-label="Folder path" title={path.map((folder) => folder.title).join(' › ')}>
        {shown.map((folder, index) => (
          <span key={folder?.id ?? `gap-${index}`} className="crumb">
            {folder ? (
              <button type="button" onClick={() => openFolder(folder.id)}>
                {folder.title}
              </button>
            ) : (
              <span>…</span>
            )}
            <span className="crumb-sep" aria-hidden="true">›</span>
          </span>
        ))}
      </nav>
    )
  }

  function renderFolderSelect(value: string | null, onChange: (value: string | null) => void, excludeId?: string | null) {
    const options = folderOptions(folders, excludeId)
    return (
      <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">None</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    )
  }

  // ---------- Sidebar ----------

  function renderFolderTree(parentId: string | null, depth: number): React.ReactNode {
    const openPath = new Set(
      folderPath(folders, screen === 'deck' ? activeDeck?.folderId ?? null : activeFolderId).map((folder) => folder.id),
    )
    return childFolders(folders, parentId).map((folder) => {
      const hasChildren = childFolders(folders, folder.id).length > 0
      const isOpen = hasChildren && (expandedFolders.includes(folder.id) || openPath.has(folder.id))
      const selected = screen === 'folder' && activeFolderId === folder.id
      return (
        <div key={folder.id}>
          <div className={selected ? 'side-row sel' : 'side-row'} style={{ paddingLeft: 6 + depth * 16 }}>
            <button
              className="disclosure"
              type="button"
              tabIndex={-1}
              aria-label={isOpen ? 'Collapse' : 'Expand'}
              style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
              onClick={() => toggleFolderOpen(folder.id)}
            >
              <span className={isOpen ? 'open' : ''}>▶</span>
            </button>
            <button className="side-link" type="button" onClick={() => openFolder(folder.id)}>
              {renderIcon('folder')}
              <span className="side-name">{folder.title}</span>
              <span className="side-count">{folderStats(folder.id).cardCount}</span>
            </button>
          </div>
          {isOpen && renderFolderTree(folder.id, depth + 1)}
        </div>
      )
    })
  }

  function renderSidebar() {
    const dueCount = cards.filter((card) => isDue(card)).length
    return (
      <aside className="sidebar">
        <nav className="side-nav">
          <div className={screen === 'decks' ? 'side-row sel' : 'side-row'}>
            <button className="side-link" type="button" onClick={goHome}>
              {renderIcon('stack')}
              <span className="side-name">All Decks</span>
              <span className="side-count">{cards.length}</span>
            </button>
          </div>
          <div className={screen === 'due' ? 'side-row sel' : 'side-row'}>
            <button className="side-link" type="button" onClick={() => goTo('due')}>
              {renderIcon('clock')}
              <span className="side-name">Due Today</span>
              <span className="side-count">{dueCount}</span>
            </button>
          </div>
          {folders.length > 0 && <h6>Folders</h6>}
          {renderFolderTree(null, 0)}
        </nav>
        <div className="streak-box" title={`Your best streak is ${plural(streak.best, 'day')}`}>
          <div className="streak-top">
            <b>{streak.current > 0 ? `${streak.current}-day streak` : 'No streak yet'}</b>
            {streak.best > 0 && <span>Best {streak.best}</span>}
          </div>
          {renderWeek(false)}
        </div>
        <div className={screen === 'settings' ? 'side-row sel' : 'side-row'}>
          <button className="side-link muted-link" type="button" onClick={() => goTo('settings')}>
            {renderIcon('gear')}
            <span className="side-name">Settings</span>
          </button>
        </div>
      </aside>
    )
  }

  // ---------- Toolbar ----------

  function renderToolbar() {
    let left: React.ReactNode = null
    let right: React.ReactNode = null

    if (screen === 'decks') {
      left = <span className="toolbar-title">All Decks</span>
      right = (
        <>
          <button className="btn" type="button" onClick={() => openNewFolderComposer(null)}>
            New Folder
          </button>
          <button className="btn" type="button" onClick={() => openNewDeckComposer(null)}>
            New Deck
          </button>
        </>
      )
    } else if (screen === 'folder' && activeFolder) {
      left = (
        <>
          {renderBreadcrumbs(activeFolder.parentId)}
          <span className="toolbar-title">{activeFolder.title}</span>
        </>
      )
      right = (
        <>
          <button className="btn" type="button" onClick={() => openFolderEditor(activeFolder)}>
            Edit Folder
          </button>
          <button className="btn" type="button" onClick={() => openNewFolderComposer(activeFolder.id)}>
            New Folder
          </button>
          <button className="btn" type="button" onClick={() => openNewDeckComposer(activeFolder.id)}>
            New Deck
          </button>
        </>
      )
    } else if (screen === 'deck' && activeDeck) {
      left = (
        <>
          {renderBreadcrumbs(activeDeck.folderId)}
          <span className="toolbar-title">{activeDeck.title}</span>
        </>
      )
      right = (
        <>
          <button className="btn" type="button" onClick={() => openDeckEditor(activeDeck)}>
            Edit Deck
          </button>
          <button className="btn" type="button" onClick={openNewCardComposer}>
            Add Card
          </button>
          <button
            className="btn primary"
            type="button"
            disabled={deckCards.length === 0}
            onClick={() => startStudySession(activeDeck.id)}
          >
            Study
          </button>
        </>
      )
    } else if (screen === 'due') {
      const dueDeckIds = decks.filter((deck) => cards.some((card) => card.deckId === deck.id && isDue(card))).map((deck) => deck.id)
      const dueCount = cards.filter((card) => isDue(card)).length
      left = <span className="toolbar-title">Due Today</span>
      right =
        dueCount > 0 ? (
          <button
            className="btn primary"
            type="button"
            onClick={() => startMixSession('Due today', dueDeckIds, 'due', { id: null, screen: 'due' })}
          >
            Study {plural(dueCount, 'Card')}
          </button>
        ) : null
    } else if (screen === 'settings') {
      left = <span className="toolbar-title">Settings</span>
    }

    return (
      <header className="toolbar">
        <div className="toolbar-left">{left}</div>
        <div className="toolbar-right">{right}</div>
      </header>
    )
  }

  // ---------- Lists ----------

  function renderToday(scopeDeckIds: string[], title: string, returnTo: StudyContext['returnTo']) {
    const ticks = 20
    const filled = Math.round(Math.min(1, todayCount / dailyGoal) * ticks)
    const goalMet = todayCount >= dailyGoal
    const dueHere = cardsInDecks(scopeDeckIds).filter((card) => isDue(card)).length
    const left = dailyGoal - todayCount
    return (
      <section className="today">
        <div className="today-text">
          <b>{goalMet ? `Today: ${plural(todayCount, 'card')}, goal done` : `Today: ${todayCount} of ${dailyGoal} cards`}</b>
          <div>
            {goalMet
              ? 'Nice work. Anything more is extra practice.'
              : `${left} more to hit your goal, about ${plural(Math.max(1, Math.round(left / 2)), 'minute')}`}
          </div>
        </div>
        <div className="ticks" aria-hidden="true">
          {Array.from({ length: ticks }, (_, index) => (
            <i key={index} className={index < filled ? 'on' : ''} style={{ animationDelay: `${index * 25}ms` }} />
          ))}
        </div>
        <span className="grow" />
        {dueHere > 0 ? (
          <button
            className="btn primary"
            type="button"
            onClick={() => startMixSession(title, scopeDeckIds, 'due', returnTo)}
          >
            Study {dueHere} Due {dueHere === 1 ? 'Card' : 'Cards'}
          </button>
        ) : (
          <span className="today-quiet">Nothing due here right now</span>
        )}
      </section>
    )
  }

  function selectionDeckIds(keys: string[]) {
    const ids = new Set<string>()
    for (const key of keys) {
      const [kind, id] = [key.slice(0, 1), key.slice(2)]
      if (kind === 'd') ids.add(id)
      else subtreeDecks(decks, folders, id).forEach((deck) => ids.add(deck.id))
    }
    return [...ids]
  }

  function toggleSelected(key: string) {
    setSelection((current) => (current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key]))
  }

  function renderList(listFolders: Folder[], listDecks: Deck[]) {
    if (!listFolders.length && !listDecks.length) return null
    return (
      <section className="list" role="table">
        <div className="list-head" role="row">
          <span />
          <span>Name</span>
          <span>Mastery</span>
          <span className="num">Due</span>
          <span>Last studied</span>
          <span />
        </div>
        {listFolders.map((folder) => {
          const scopeCards = cardsInDecks(subtreeDecks(decks, folders, folder.id).map((deck) => deck.id))
          const stats = folderStats(folder.id)
          const key = `f:${folder.id}`
          return (
            <div key={key} className="list-row" role="row" onClick={() => openFolder(folder.id)}>
              <span onClick={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${folder.title}`}
                  checked={selection.includes(key)}
                  onChange={() => toggleSelected(key)}
                />
              </span>
              <span className="name-cell">
                {renderIcon('folder')}
                <span>
                  <span className="row-title">{folder.title}</span>
                  <span className="row-sub">
                    Folder · {plural(stats.deckCount, 'deck')}
                    {stats.subfolderCount > 0 ? ` · ${plural(stats.subfolderCount, 'folder')}` : ''}
                  </span>
                </span>
              </span>
              {renderMastery(scopeCards)}
              <span className={stats.dueCount ? 'num due' : 'num zero'}>{stats.dueCount}</span>
              <span className="row-sub">{timeAgo(lastStudied(scopeCards))}</span>
              <span className="row-action">
                {stats.cardCount > 0 && (
                  <button
                    className="btn"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      startMixSession(
                        folder.title,
                        subtreeDecks(decks, folders, folder.id).map((deck) => deck.id),
                        'all',
                        { id: folder.id, screen: 'folder' },
                      )
                    }}
                  >
                    Study
                  </button>
                )}
              </span>
            </div>
          )
        })}
        {listDecks.map((deck) => {
          const scopeCards = cards.filter((card) => card.deckId === deck.id)
          const dueCount = scopeCards.filter((card) => isDue(card)).length
          const key = `d:${deck.id}`
          return (
            <div key={key} className="list-row" role="row" onClick={() => openDeck(deck.id)}>
              <span onClick={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${deck.title}`}
                  checked={selection.includes(key)}
                  onChange={() => toggleSelected(key)}
                />
              </span>
              <span className="name-cell">
                {renderIcon('deck')}
                <span>
                  <span className="row-title">{deck.title}</span>
                  <span className="row-sub">{deck.description || plural(scopeCards.length, 'card')}</span>
                </span>
              </span>
              {renderMastery(scopeCards)}
              <span className={dueCount ? 'num due' : 'num zero'}>{dueCount}</span>
              <span className="row-sub">{timeAgo(lastStudied(scopeCards))}</span>
              <span className="row-action">
                {scopeCards.length > 0 && (
                  <button
                    className="btn"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      startStudySession(deck.id)
                    }}
                  >
                    Study
                  </button>
                )}
              </span>
            </div>
          )
        })}
      </section>
    )
  }

  function renderSelectionBar(scopeTitle: string, returnTo: StudyContext['returnTo']) {
    if (!selection.length) return null
    const deckIds = selectionDeckIds(selection)
    const scopeCards = cardsInDecks(deckIds).filter((card) => mixMode === 'all' || isDue(card))
    return (
      <div className="selection-bar" role="region" aria-label="Revision mix">
        <span>
          <b>{plural(deckIds.length, 'deck')} selected</b> · {plural(scopeCards.length, 'card')}, shuffled together
        </span>
        <span className="seg" role="group" aria-label="Which cards">
          <button type="button" className={mixMode === 'all' ? 'on' : ''} onClick={() => setMixMode('all')}>
            All Cards
          </button>
          <button type="button" className={mixMode === 'due' ? 'on' : ''} onClick={() => setMixMode('due')}>
            Due Only
          </button>
        </span>
        <span className="grow" />
        <button className="btn ghost" type="button" onClick={() => setSelection([])}>
          Clear
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={scopeCards.length === 0}
          onClick={() => startMixSession(`${scopeTitle} · Revision mix`, deckIds, mixMode, returnTo)}
        >
          Study Selected
        </button>
      </div>
    )
  }

  // ---------- Sheets ----------

  function closeCardSheet() {
    resetCardComposer()
    setCardComposerOpen(false)
  }

  function renderDeckSheet() {
    const editing = Boolean(deckEditorId)
    const close = () => {
      setDeckComposerOpen(false)
      resetDeckComposer()
    }
    const parentFolder = deckDraft.folderId ? folders.find((folder) => folder.id === deckDraft.folderId) : null
    return (
      <Sheet onClose={close}>
      <form onSubmit={handleSaveDeck}>
        <h2>{editing ? 'Edit Deck' : parentFolder ? `New Deck in ${parentFolder.title}` : 'New Deck'}</h2>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            value={deckDraft.title}
            autoFocus
            onChange={(event) => setDeckDraft((current) => ({ ...current, title: event.target.value }))}
            placeholder="Presentation 1"
          />
        </label>
        <label className="field">
          <span>Description</span>
          <input
            type="text"
            value={deckDraft.description}
            onChange={(event) => setDeckDraft((current) => ({ ...current, description: event.target.value }))}
            placeholder="Optional"
          />
        </label>
        {folders.length > 0 && (
          <label className="field">
            <span>Folder</span>
            {renderFolderSelect(deckDraft.folderId, (folderId) => setDeckDraft((current) => ({ ...current, folderId })))}
          </label>
        )}
        <div className="sheet-actions">
          {editing && deckEditorId && (
            <button className="btn danger" type="button" onClick={() => handleDeleteDeck(deckEditorId)}>
              Delete Deck
            </button>
          )}
          <span className="grow" />
          <button className="btn" type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={!deckDraft.title.trim()}>
            {editing ? 'Save' : 'Create Deck'}
          </button>
        </div>
      </form>
      </Sheet>
    )
  }

  function renderFolderSheet() {
    const editing = Boolean(folderEditorId)
    const close = () => {
      setFolderComposerOpen(false)
      setFolderEditorId(null)
    }
    const parentFolder = folderDraft.parentId ? folders.find((folder) => folder.id === folderDraft.parentId) : null
    return (
      <Sheet onClose={close}>
      <form onSubmit={handleSaveFolder}>
        <h2>{editing ? 'Edit Folder' : parentFolder ? `New Folder in ${parentFolder.title}` : 'New Folder'}</h2>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            value={folderDraft.title}
            autoFocus
            onChange={(event) => setFolderDraft((current) => ({ ...current, title: event.target.value }))}
            placeholder="Microbio"
          />
        </label>
        <label className="field">
          <span>Description</span>
          <input
            type="text"
            value={folderDraft.description}
            onChange={(event) => setFolderDraft((current) => ({ ...current, description: event.target.value }))}
            placeholder="Optional, e.g. a course code"
          />
        </label>
        {folders.length > (editing ? 1 : 0) && (
          <label className="field">
            <span>Inside</span>
            {renderFolderSelect(
              folderDraft.parentId,
              (parentId) => setFolderDraft((current) => ({ ...current, parentId })),
              folderEditorId,
            )}
          </label>
        )}
        <div className="sheet-actions">
          {editing && folderEditorId && (
            <button className="btn danger" type="button" onClick={() => handleDeleteFolder(folderEditorId)}>
              Delete Folder
            </button>
          )}
          <span className="grow" />
          <button className="btn" type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" type="submit" disabled={!folderDraft.title.trim()}>
            {editing ? 'Save' : 'Create Folder'}
          </button>
        </div>
      </form>
      </Sheet>
    )
  }

  function renderCardSheet() {
    if (!activeDeck) return null
    const editing = Boolean(cardEditorId)
    return (
      <Sheet onClose={closeCardSheet} wide>
      <form onSubmit={handleSaveCard}>
        <h2>{editing ? 'Edit Card' : `New Card in ${activeDeck.title}`}</h2>
        <label className="field">
          <span>Question</span>
          <textarea
            className="card-text"
            rows={3}
            autoFocus
            value={cardDraft.front}
            onChange={(event) => setCardDraft((current) => ({ ...current, front: event.target.value }))}
            placeholder="What do you want to remember?"
          />
        </label>
        <label className="field">
          <span>Answer</span>
          <textarea
            className="card-text"
            rows={3}
            value={cardDraft.back}
            onChange={(event) => setCardDraft((current) => ({ ...current, back: event.target.value }))}
            placeholder="Write the answer"
          />
        </label>
        <input
          ref={cardImageRef}
          className="hidden-input"
          type="file"
          accept="image/*"
          multiple
          onChange={handleCardImageChange}
        />
        {cardDraft.imageUrls.length > 0 && (
          <div className="image-grid">
            {cardDraft.imageUrls.map((imageUrl, index) => (
              <div key={`${imageUrl}-${index}`} className="image-preview">
                <img src={imageUrl} alt={`Picture ${index + 1}`} />
                <button type="button" aria-label="Remove picture" onClick={() => removeCardImage(index)}>
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="sheet-actions">
          <button className="btn" type="button" disabled={cardImagesBusy} onClick={() => cardImageRef.current?.click()}>
            {cardImagesBusy ? 'Adding…' : 'Add Picture…'}
          </button>
          <span className="grow" />
          <button className="btn" type="button" onClick={closeCardSheet}>
            Cancel
          </button>
          <button
            className="btn primary"
            type="submit"
            disabled={cardImagesBusy || !cardDraft.front.trim() || !cardDraft.back.trim()}
          >
            {editing ? 'Save' : 'Add Card'}
          </button>
        </div>
      </form>
      </Sheet>
    )
  }

  // ---------- Card faces (study and preview) ----------

  function cardTextClass(text: string) {
    if (text.length > 260) return 'q small'
    if (text.length > 110) return 'q medium'
    return 'q'
  }

  function renderFaces(card: Card, label: string, frontHint: string, backHint: string) {
    const level = masteryLevel(card)
    const head = (
      <div className="face-head">
        <span>{label}</span>
        <span className="lvl" title={LEVEL_NAMES[level]}>
          {[1, 2, 3, 4].map((index) => (
            <i key={index} className={index <= level ? 'on' : ''} />
          ))}
        </span>
      </div>
    )
    const image = card.imageUrls[0] ? <img className="face-image" src={card.imageUrls[0]} alt="" /> : null
    return (
      <>
        <div className="face front">
          {head}
          <div className="face-body">
            {image}
            <div className={cardTextClass(card.front)}>{card.front}</div>
          </div>
          <div className="face-hint">{frontHint}</div>
        </div>
        <div className="face back">
          {head}
          <div className="face-body">
            {image}
            <div className={cardTextClass(card.back)}>{card.back}</div>
          </div>
          <div className="face-hint">{backHint}</div>
        </div>
      </>
    )
  }

  // ---------- Screens ----------

  if (!loaded) {
    return <div className="boot paper" />
  }

  if (!sessionUser) {
    return (
      <div className="boot paper">
        <div className="boot-message">
          <h1>Flashcraft could not open</h1>
          <p>{loadError || 'Quit the app and open it again.'}</p>
        </div>
      </div>
    )
  }

  const rootFolders = childFolders(folders, null)
  const rootDecks = childDecks(decks, null)
  const hasAnything = decks.length > 0 || folders.length > 0
  const ratingsShown = revealed || answerCheck !== null

  function renderDecksScreen() {
    if (!hasAnything) {
      return (
        <div className="content paper">
          <div className="empty">
            <div className="empty-cards" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <h2>No decks yet</h2>
            <p>Make a deck for each topic, then add cards to it. Folders keep a whole course together.</p>
            <div className="empty-actions">
              <button className="btn" type="button" onClick={() => openNewFolderComposer(null)}>
                New Folder
              </button>
              <button className="btn primary" type="button" onClick={() => openNewDeckComposer(null)}>
                New Deck
              </button>
            </div>
          </div>
        </div>
      )
    }
    return (
      <div className="content paper">
        <h1>All Decks</h1>
        <p className="meta">
          {plural(decks.length, 'deck')} · {plural(cards.length, 'card')}
        </p>
        {renderToday(
          decks.map((deck) => deck.id),
          'Due today',
          { id: null, screen: 'decks' },
        )}
        {renderList(rootFolders, rootDecks)}
        {renderSelectionBar('All Decks', { id: null, screen: 'decks' })}
      </div>
    )
  }

  function renderFolderScreen(folder: Folder) {
    const stats = folderStats(folder.id)
    const subfolders = childFolders(folders, folder.id)
    const folderDecks = childDecks(decks, folder.id)
    const scopeDeckIds = subtreeDecks(decks, folders, folder.id).map((deck) => deck.id)
    return (
      <div className="content paper">
        <h1>{folder.title}</h1>
        <p className="meta">
          {[folder.description, plural(stats.deckCount, 'deck'), plural(stats.cardCount, 'card')].filter(Boolean).join(' · ')}
        </p>
        {stats.cardCount > 0 && renderToday(scopeDeckIds, folder.title, { id: folder.id, screen: 'folder' })}
        {renderList(subfolders, folderDecks)}
        {!subfolders.length && !folderDecks.length && (
          <div className="empty">
            <h2>This folder is empty</h2>
            <p>Add a deck for each section of the course. Existing decks can be moved here with Edit Deck.</p>
            <div className="empty-actions">
              <button className="btn primary" type="button" onClick={() => openNewDeckComposer(folder.id)}>
                New Deck
              </button>
            </div>
          </div>
        )}
        {renderSelectionBar(folder.title, { id: folder.id, screen: 'folder' })}
      </div>
    )
  }

  function renderDueScreen() {
    const dueDecks = decks
      .map((deck) => ({ deck, due: cards.filter((card) => card.deckId === deck.id && isDue(card)).length }))
      .filter((entry) => entry.due > 0)
      .sort((left, right) => right.due - left.due)
    const total = dueDecks.reduce((sum, entry) => sum + entry.due, 0)
    return (
      <div className="content paper">
        <h1>Due Today</h1>
        <p className="meta">
          {total
            ? `${plural(total, 'card')} across ${plural(dueDecks.length, 'deck')}. About ${plural(Math.max(1, Math.round(total / 2)), 'minute')}.`
            : 'Nothing is due.'}
        </p>
        {total === 0 ? (
          <div className="empty">
            <h2>You're all caught up</h2>
            <p>Cards come back here on the day they're ready for another look.</p>
          </div>
        ) : (
          <section className="list due-list" role="table">
            <div className="list-head" role="row">
              <span>Deck</span>
              <span>Folder</span>
              <span className="num">Due</span>
              <span />
            </div>
            {dueDecks.map(({ deck, due }) => (
              <div key={deck.id} className="list-row" role="row" onClick={() => openDeck(deck.id)}>
                <span className="name-cell">
                  {renderIcon('deck')}
                  <span className="row-title">{deck.title}</span>
                </span>
                <span className="row-sub">
                  {folderPath(folders, deck.folderId)
                    .map((folder) => folder.title)
                    .join(' › ') || 'No folder'}
                </span>
                <span className="num due">{due}</span>
                <span className="row-action">
                  <button
                    className="btn"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      startMixSession(deck.title, [deck.id], 'due', { id: null, screen: 'due' })
                    }}
                  >
                    Study
                  </button>
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
    )
  }

  function renderDeckScreen(deck: Deck) {
    const counts = levelCounts(deckCards)
    const dueCount = deckCards.filter((card) => isDue(card)).length
    return (
      <div className="content paper">
        <h1>{deck.title}</h1>
        <p className="meta">
          {[deck.description, plural(deckCards.length, 'card'), `${dueCount} due`].filter(Boolean).join(' · ')}
        </p>
        {deckCards.length === 0 ? (
          <div className="empty">
            <h2>No cards yet</h2>
            <p>Write a question on the front and the answer on the back. You can add pictures too.</p>
            <div className="empty-actions">
              <button className="btn primary" type="button" onClick={openNewCardComposer}>
                Add Card
              </button>
            </div>
          </div>
        ) : (
          <>
            <section className="today levels">
              {LEVEL_NAMES.map((name, level) => (
                <div key={name} className="level-stat">
                  <span className={`level-dot m${level}`} />
                  <b>{counts[level]}</b>
                  <span>{name}</span>
                </div>
              ))}
              <span className="grow" />
              <input
                className="search"
                type="search"
                value={cardSearch}
                onChange={(event) => setCardSearch(event.target.value)}
                placeholder="Search cards"
                aria-label="Search cards"
              />
            </section>
            {!filteredDeckCards.length ? (
              <div className="empty">
                <p>No cards match "{cardSearch.trim()}".</p>
              </div>
            ) : (
              <section className="list card-list" role="table">
                <div className="list-head" role="row">
                  <span>Question</span>
                  <span>Answer</span>
                  <span>Level</span>
                  <span>Next review</span>
                  <span />
                </div>
                {filteredDeckCards.map((card) => (
                  <div key={card.id} className="list-row" role="row" onClick={() => openCardPreview(card)}>
                    <span className="row-title clamp">
                      {card.front}
                      {card.imageUrls.length > 0 && <span className="pic-tag">Picture</span>}
                    </span>
                    <span className="row-sub clamp">{card.back}</span>
                    <span className="row-sub">{LEVEL_NAMES[masteryLevel(card)]}</span>
                    <span className={isDue(card) ? 'row-sub due' : 'row-sub'}>{nextReviewText(card.nextReviewAt)}</span>
                    <span className="row-action" onClick={(event) => event.stopPropagation()}>
                      <button className="btn ghost" type="button" onClick={() => openCardEditor(card)}>
                        Edit
                      </button>
                      <button className="btn ghost danger-text" type="button" onClick={() => handleDeleteCard(card.id)}>
                        Delete
                      </button>
                    </span>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    )
  }

  function renderSettingsScreen() {
    return (
      <div className="content paper">
        <h1>Settings</h1>
        <section className="settings">
          <div className="setting">
            <div>
              <b>Daily goal</b>
              <p>How many cards a day you're aiming for. It fills the bar on the home screen.</p>
            </div>
            <span className="seg" role="group" aria-label="Daily goal">
              {GOAL_OPTIONS.map((goal) => (
                <button key={goal} type="button" className={dailyGoal === goal ? 'on' : ''} onClick={() => setDailyGoal(goal)}>
                  {goal} cards
                </button>
              ))}
            </span>
          </div>
          <div className="setting">
            <div>
              <b>Accent colour</b>
              <p>Used for buttons, progress and mastery.</p>
            </div>
            <div className="swatches" role="radiogroup" aria-label="Accent colour">
              {THEMES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={theme === option.id}
                  className={theme === option.id ? 'swatch on' : 'swatch'}
                  onClick={() => setTheme(option.id)}
                >
                  <i style={{ background: option.accent }} />
                  {option.name}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    )
  }

  function renderSummary() {
    if (!studyContext) return null
    const sessionIds = Object.keys(sessionInfo.startLevels)
    const sessionCards = cards.filter((card) => sessionIds.includes(card.id))
    const before = [0, 0, 0, 0, 0]
    sessionIds.forEach((id) => (before[sessionInfo.startLevels[id]] += 1))
    const after = levelCounts(sessionCards)
    const movedUp = sessionCards.filter((card) => masteryLevel(card) > (sessionInfo.startLevels[card.id] ?? 0))
    const movedUpIds = new Set(movedUp.map((card) => card.id))
    const tries = Object.values(sessionInfo.firstTry)
    const firstTimeRight = tries.length ? Math.round((tries.filter((rating) => rating !== 'again').length / tries.length) * 100) : 0
    const minutes = Math.max(1, Math.round((sessionInfo.lastReviewAt - sessionInfo.startedAt) / 60000))
    const goalLine =
      todayCount >= dailyGoal
        ? sessionInfo.goalMetBefore
          ? 'Today’s goal was already done.'
          : 'You hit today’s goal.'
        : `${dailyGoal - todayCount} more for today’s goal.`

    return (
      <div className="summary">
        <h2>
          Done: {plural(sessionCards.length, 'card')} in {plural(minutes, 'minute')}
        </h2>
        <p className="lede">
          {movedUp.length ? `${plural(movedUp.length, 'card')} moved up a level. ` : ''}
          {goalLine}
        </p>
        <div className="ladder">
          {LEVEL_NAMES.map((name, level) => {
            const levelCards = sessionCards.filter((card) => masteryLevel(card) === level).slice(0, 6)
            const delta = after[level] - before[level]
            return (
              <div key={name} className="rung">
                <div className="rung-col">
                  {levelCards.map((card, index) => (
                    <i
                      key={card.id}
                      className={`m${level}${movedUpIds.has(card.id) ? ' up' : ''}`}
                      style={{ animationDelay: `${level * 80 + index * 40}ms` }}
                    />
                  ))}
                </div>
                <b>{name}</b>
                <span>
                  {after[level]}
                  {delta !== 0 && <span className="delta"> {delta > 0 ? `+${delta}` : `−${-delta}`}</span>}
                </span>
              </div>
            )
          })}
        </div>
        <div className="stats">
          <div>
            <b>{firstTimeRight}%</b>right first time
          </div>
          <div>
            <b>{sessionInfo.bestRun}</b>best run
          </div>
          <div>
            <b>{sessionInfo.shaky.length}</b>marked Hard or Again
          </div>
        </div>
        <div className="streak-line">
          {renderWeek(!sessionInfo.studiedTodayBefore)}
          <div>
            <b>{streak.current}-day streak</b>
            <div className="row-sub">Your best is {plural(streak.best, 'day')}</div>
          </div>
        </div>
        <div className="sheet-actions">
          <span className="grow" />
          <button className="btn" type="button" onClick={leaveStudy}>
            Done
          </button>
          {sessionInfo.shaky.length > 0 ? (
            <button className="btn primary" type="button" onClick={reviewShakyCards}>
              Review the {plural(sessionInfo.shaky.length, 'Hard Card')}
            </button>
          ) : (
            <button className="btn primary" type="button" onClick={restartStudy}>
              Study Again
            </button>
          )}
        </div>
      </div>
    )
  }

  function renderStudyScreen(context: StudyContext) {
    const remaining = Math.max(0, studyQueue.length - studyIndex - 1)
    const doneCount = sessionStats.reviewed - sessionStats.again
    // Card and pile sizes follow the window, so the fly-to-pile motion always lands on the pile.
    const areaWidth = Math.min(1100, stageWidth - 48)
    const pileWidth = 120
    const cardWidth = Math.max(380, Math.min(640, areaWidth - pileWidth * 2 - 64))
    const cardHeight = Math.round(cardWidth * 0.6)
    const geometry = {
      '--card-w': `${cardWidth}px`,
      '--card-h': `${cardHeight}px`,
      '--pile-w': `${pileWidth}px`,
      '--pile-h': `${Math.round(pileWidth * 0.6)}px`,
      '--fly-x': `${areaWidth / 2 - pileWidth / 2}px`,
      '--fly-scale': `${pileWidth / cardWidth}`,
      width: `${areaWidth}px`,
    } as React.CSSProperties
    const returnLabel =
      context.returnTo.screen === 'deck'
        ? decks.find((deck) => deck.id === context.returnTo.id)?.title ?? 'Back'
        : context.returnTo.screen === 'folder'
          ? folders.find((folder) => folder.id === context.returnTo.id)?.title ?? 'Back'
          : context.returnTo.screen === 'due'
            ? 'Due Today'
            : 'All Decks'

    return (
      <section className="study">
        <header className="toolbar study-toolbar">
          <div className="toolbar-left">
            <button className="btn ghost" type="button" onClick={leaveStudy}>
              ‹ {returnLabel}
            </button>
          </div>
          <span className="toolbar-title center">{context.title}</span>
          <div className="toolbar-right">
            <span className="row-sub">
              {currentCard ? `${Math.min(studyIndex + 1, studyQueue.length)} of ${studyQueue.length}` : ''}
            </span>
          </div>
        </header>
        <div className="progress" aria-hidden="true">
          <i style={{ width: `${studyQueue.length ? (studyIndex / studyQueue.length) * 100 : 0}%` }} />
        </div>
        <div className="stage paper" ref={stageRef}>
          {!studyQueue.length && (
            <div className="empty">
              <h2>No cards to study</h2>
              <p>
                {context.mixMode === 'due'
                  ? 'Nothing here is due right now. Try studying all cards instead.'
                  : 'Add some cards first, then come back.'}
              </p>
              <div className="empty-actions">
                <button className="btn" type="button" onClick={leaveStudy}>
                  Back
                </button>
              </div>
            </div>
          )}

          {sessionComplete && renderSummary()}

          {currentCard && (
            <>
              <div className={run >= 3 ? 'runline show' : 'runline'}>{run} in a row</div>
              <div className="table-area" style={geometry}>
                <div className={remaining ? 'pile left' : 'pile left is-empty'}>
                  {Array.from({ length: Math.min(remaining, 5) }, (_, index) => (
                    <i key={index} className="mini" style={{ transform: `translate(${index}px, ${-index * 3}px) rotate(${index % 2 ? 0.8 : -0.6}deg)` }} />
                  ))}
                  <b className="pile-count" style={{ marginTop: -Math.min(remaining, 5) * 1.5 }}>
                    {remaining}
                  </b>
                  <span className="pile-cap">To go</span>
                </div>
                <div className={doneCount ? 'pile right' : 'pile right is-empty'}>
                  {Array.from({ length: Math.min(doneCount, 5) }, (_, index) => (
                    <i key={index} className="mini" style={{ transform: `translate(${index}px, ${-index * 3}px) rotate(${index % 2 ? 0.8 : -0.6}deg)` }} />
                  ))}
                  <b key={doneBump} className="pile-count pop" style={{ marginTop: -Math.min(doneCount, 5) * 1.5 }}>
                    {doneCount}
                  </b>
                  <span className="pile-cap">Done</span>
                </div>
                <div className="card-stack">
                  <i className="under" style={{ transform: 'translate(5px, 7px) rotate(0.9deg)' }} />
                  <i className="under" style={{ transform: 'translate(2px, 3px) rotate(0.4deg)' }} />
                  <button
                    key={`${currentCard.id}-${studyIndex}`}
                    type="button"
                    className={['study-card', revealed ? 'flipped' : '', leaving ? `to-${leaving}` : 'deal'].join(' ')}
                    onClick={() => !leaving && setRevealed((value) => !value)}
                    aria-label={revealed ? 'Show the question' : 'Show the answer'}
                  >
                    {renderFaces(
                      currentCard,
                      context.kind === 'mix' && currentCardDeck
                        ? [...folderPath(folders, currentCardDeck.folderId).slice(-1).map((folder) => folder.title), currentCardDeck.title].join(' › ')
                        : (currentCardDeck?.title ?? ''),
                      'Click or press space to flip',
                      'How well did you know it?',
                    )}
                  </button>
                </div>
                {levelUpKey > 0 && (
                  <span key={levelUpKey} className="float">
                    +1 level
                  </span>
                )}
              </div>

              <div className="study-actions">
                {!ratingsShown && (
                  <form className="answer-form" onSubmit={handleCheckTypedAnswer}>
                    <input
                      type="text"
                      value={typedAnswer}
                      onChange={(event) => setTypedAnswer(event.target.value)}
                      placeholder="Type the answer, or just flip the card"
                      spellCheck
                    />
                    <button className="btn primary" type="submit" disabled={!typedAnswer.trim()}>
                      Check
                    </button>
                  </form>
                )}

                {answerCheck && (
                  <div className={`verdict ${answerCheck.verdict}`}>
                    {answerCheck.verdict === 'correct' && <b>Correct.</b>}
                    {answerCheck.verdict === 'almost' && (
                      <>
                        <b>Almost. Check the spelling:</b>
                        <span>
                          you wrote{' '}
                          <em>
                            <DiffText parts={answerCheck.typed} mark="extra" />
                          </em>
                          , it's{' '}
                          <em>
                            <DiffText parts={answerCheck.expected} mark="missing" />
                          </em>
                        </span>
                        <button
                          className="link"
                          type="button"
                          onClick={() => setAnswerCheck({ ...answerCheck, verdict: 'correct' })}
                        >
                          Count as correct
                        </button>
                      </>
                    )}
                    {answerCheck.verdict === 'wrong' && (
                      <>
                        <b>Not quite.</b>
                        <span>
                          You wrote <em>{typedAnswer}</em>
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div className={ratingsShown ? 'rate' : 'rate off'} aria-hidden={!ratingsShown}>
                  {(
                    [
                      ['again', 'Again', '1'],
                      ['hard', 'Hard', '2'],
                      ['good', 'Medium', '3'],
                      ['easy', 'Easy', '4'],
                    ] as Array<[ReviewRating, string, string]>
                  ).map(([rating, label, key]) => (
                    <button
                      key={rating}
                      type="button"
                      tabIndex={ratingsShown ? 0 : -1}
                      className={
                        rating === (answerCheck?.verdict === 'wrong' ? 'again' : 'easy') ? 'btn primary' : 'btn'
                      }
                      onClick={() => handleReview(rating)}
                    >
                      {label}
                      <small>
                        <kbd>{key}</kbd>
                        {nextReviewLabel(currentCard, rating)}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    )
  }

  return (
    <div className={screen === 'study' ? 'app is-study' : 'app'}>
      {screen !== 'study' && renderSidebar()}
      <main className="main">
        {screen !== 'study' && renderToolbar()}
        {syncStatus === 'error' && (
          <div className="save-error">Flashcraft couldn't save your latest changes. It will keep trying.</div>
        )}
        {screen === 'decks' && renderDecksScreen()}
        {screen === 'folder' && activeFolder && renderFolderScreen(activeFolder)}
        {screen === 'due' && renderDueScreen()}
        {screen === 'deck' && activeDeck && renderDeckScreen(activeDeck)}
        {screen === 'settings' && renderSettingsScreen()}
        {screen === 'study' && studyContext && renderStudyScreen(studyContext)}
      </main>

      {deckComposerOpen && renderDeckSheet()}
      {folderComposerOpen && renderFolderSheet()}
      {cardComposerOpen && renderCardSheet()}

      {previewCard && (
        <Sheet onClose={() => setPreviewCardId(null)} wide>
          <div className="preview">
            <div className="preview-card">
              <button
                type="button"
                className={previewRevealed ? 'study-card flipped' : 'study-card'}
                onClick={() => setPreviewRevealed((value) => !value)}
              >
                {renderFaces(previewCard, activeDeck?.title ?? '', 'Click to flip', 'Click to flip back')}
              </button>
            </div>
            <div className="sheet-actions">
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setPreviewCardId(null)
                  openCardEditor(previewCard)
                }}
              >
                Edit
              </button>
              <span className="grow" />
              <button className="btn primary" type="button" onClick={() => setPreviewCardId(null)}>
                Done
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {toast && (
        <div key={toast.id} className={`toast toast-${toast.tone}`} role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                toast.onAction?.()
                setToast(null)
              }}
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default App
