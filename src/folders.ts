import type { Deck, Folder } from './types'

export function childFolders(folders: Folder[], parentId: string | null) {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .sort((left, right) => left.title.localeCompare(right.title, undefined, { numeric: true }))
}

export function childDecks(decks: Deck[], folderId: string | null) {
  return decks.filter((deck) => deck.folderId === folderId)
}

/** The folder and every folder nested inside it, at any depth. */
export function subtreeFolderIds(folders: Folder[], rootId: string) {
  const ids = new Set<string>([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id)
        grew = true
      }
    }
  }
  return ids
}

/** Every deck inside a folder, including decks in its subfolders. */
export function subtreeDecks(decks: Deck[], folders: Folder[], rootId: string) {
  const ids = subtreeFolderIds(folders, rootId)
  return decks.filter((deck) => deck.folderId !== null && ids.has(deck.folderId))
}

/** Root-first list of folders leading to (and including) the given folder. */
export function folderPath(folders: Folder[], folderId: string | null) {
  const path: Folder[] = []
  const seen = new Set<string>()
  let current = folderId ? folders.find((folder) => folder.id === folderId) : undefined
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current)
    current = current.parentId ? folders.find((folder) => folder.id === current?.parentId) : undefined
  }
  return path
}

/** Indented options for a "Folder" dropdown. Pass excludeId to hide a folder and everything inside it. */
export function folderOptions(folders: Folder[], excludeId?: string | null) {
  const excluded = excludeId ? subtreeFolderIds(folders, excludeId) : new Set<string>()
  const options: Array<{ id: string; label: string }> = []
  const walk = (parentId: string | null, depth: number) => {
    for (const folder of childFolders(folders, parentId)) {
      if (excluded.has(folder.id)) continue
      options.push({ id: folder.id, label: `${' '.repeat(depth)}${folder.title}` })
      walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return options
}

/** Folders whose parent no longer exists are treated as top-level, so nothing ever disappears. */
export function repairFolders(folders: Folder[]) {
  const ids = new Set(folders.map((folder) => folder.id))
  return folders.map((folder) =>
    folder.parentId && !ids.has(folder.parentId) ? { ...folder, parentId: null } : folder,
  )
}
