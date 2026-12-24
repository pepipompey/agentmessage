// What is being written in each conversation. It outlives switching to another one and a reload.
import { store, stored } from './storage'

const DRAFTS_KEY = 'agentmessage.drafts'

export type Draft = { text: string; to?: string; replyTo?: number }

export function loadDraft(room: string): Draft {
  const all = stored<Draft>(DRAFTS_KEY)
  return Object.hasOwn(all, room) ? all[room] : { text: '' }
}

export function saveDraft(room: string, draft: Draft): void {
  const { [room]: _, ...others } = stored<Draft>(DRAFTS_KEY)
  const empty = !draft.text && !draft.to && !draft.replyTo
  store(DRAFTS_KEY, empty ? others : { ...others, [room]: draft })
}

export const clearDrafts = (): void => localStorage.removeItem(DRAFTS_KEY)
