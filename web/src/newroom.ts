// The form behind the pencil: opens the conversation under the name the server and the plugins would give it.
// It comes to be with its first message.
import { slug } from '../../shared/name'
import { t } from './i18n'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function createNewRoom(open: (room: string) => void) {
  const form = $<HTMLFormElement>('new'), name = $<HTMLInputElement>('new-name'), pencil = $('compose')

  function show(shown: boolean) {
    form.hidden = !shown
    pencil.setAttribute('aria-expanded', String(shown))
    $('new-error').textContent = ''
    name.value = ''
    if (shown) name.focus()
  }
  pencil.addEventListener('click', () => show(!!form.hidden))
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    show(false)
    pencil.focus()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const room = slug(name.value)
    if (!room) {
      $('new-error').textContent = t('newBad')
      return
    }
    show(false)
    open(room)
  })

  return { get shown() { return !form.hidden } }
}
