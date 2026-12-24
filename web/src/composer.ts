// The field at the bottom: what is being written, to whom, and what it answers.
import { MAX_TEXT_BYTES } from '../../shared/protocol'
import { loadDraft, saveDraft, type Draft } from './drafts'
import { t } from './i18n'
import { oneLine } from './model'

type Options = {
  send: (draft: Draft) => void
  complain: (text: string) => void
  /** A message of the open conversation, when it is loaded. */
  quote: (seq: number) => { from: string; text: string } | undefined
  jump: (seq: number) => void
}

export function createComposer(form: HTMLFormElement, { send, complain, quote, jump }: Options) {
  const part = <T extends HTMLElement>(selector: string) => form.querySelector<T>(selector)!
  const text = part<HTMLTextAreaElement>('#text'), to = part('#to'), reply = part('#reply')
  let room = ''
  let draft: Draft = { text: '' }

  function show() {
    to.hidden = !draft.to
    part('#to .whom').textContent = t('to', { agent: draft.to ?? '' })
    reply.hidden = !draft.replyTo
    const original = draft.replyTo ? quote(draft.replyTo) : undefined
    part('#reply b').textContent = original ? t('replyTo', { from: original.from }) : ''
    part('#reply span').textContent = original ? oneLine(original.text) : t('earlier')
  }

  function fit() {
    text.style.height = ''
    text.style.height = `${text.scrollHeight}px`
    form.classList.toggle('has-text', !!text.value.trim())
  }

  function change(next: Partial<Draft>) {
    draft = Object.fromEntries(Object.entries({ ...draft, ...next }).filter(([, value]) => value !== undefined)) as Draft
    saveDraft(room, draft)
    show()
  }

  function fill() {
    text.value = draft.text
    show()
    fit()
    if (!draft.text) text.style.height = ''
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    const written = text.value.trim()
    if (!room || !written) return
    if (new TextEncoder().encode(written).length > MAX_TEXT_BYTES) return complain(t('tooLong'))
    complain('')
    const sent = { ...draft, text: written }
    saveDraft(room, draft = { text: '' })
    fill()
    send(sent)
  })
  text.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    form.requestSubmit()
  })
  text.addEventListener('input', () => {
    change({ text: text.value })
    fit()
  })
  part('#to .drop').addEventListener('click', () => { change({ to: undefined }); text.focus() })
  part('#reply .drop').addEventListener('click', () => { change({ replyTo: undefined }); text.focus() })
  part('#reply .quoted').addEventListener('click', () => { if (draft.replyTo) jump(draft.replyTo) })

  return {
    open(next: string): void {
      room = next
      draft = loadDraft(room)
      fill()
    },
    writeTo(agent: string): void { change({ to: agent }); text.focus() },
    reply(seq: number): void { change({ replyTo: seq }); text.focus({ preventScroll: true }) },
    // It may still be sliding in from the side, and must not be scrolled to.
    focus: (): void => text.focus({ preventScroll: true }),
    get writing(): boolean { return !!text.value.trim() },
    /** The message being answered may have been loaded since. */
    refresh: show,
  }
}
