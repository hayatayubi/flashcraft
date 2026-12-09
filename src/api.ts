import type { AppState, AuthUser } from './types'

type ApiErrorPayload = {
  error?: string
}

export type AppHealth = {
  ok: true
}

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  })

  const contentType = response.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  const data = isJson ? ((await response.json()) as T | ApiErrorPayload) : null

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Request failed with status ${response.status}`
    throw new Error(message)
  }

  return data as T
}

export function getSession() {
  return request<{ user: AuthUser }>('/api/session')
}

export function fetchHealth() {
  return request<AppHealth>('/api/health')
}

export function fetchRemoteState() {
  return request<{ state: AppState | null }>('/api/app-state')
}

export function saveRemoteState(state: AppState) {
  return request<{ ok: true; savedAt: string }>('/api/app-state', {
    body: JSON.stringify({ state }),
    method: 'PUT',
  })
}

// Card pictures are uploaded as files and referenced by URL, so the deck data stays small.
export async function uploadImage(image: Blob) {
  const response = await fetch('/api/images', {
    body: image,
    headers: { 'Content-Type': image.type || 'application/octet-stream' },
    method: 'POST',
  })
  const data = (await response.json().catch(() => null)) as { error?: string; url?: string } | null
  if (!response.ok || !data?.url) {
    throw new Error(data?.error ?? 'Could not save that picture.')
  }
  return data.url
}
