// Every phrase the page shows, in both languages. The English one must have the same keys, or the build fails.
const cs = {
  loginLabel: 'Vlož svůj token',
  loginButton: 'Přihlásit',
  tokenInvalid: 'Token neplatí. Zkontroluj ho a zkus to znovu.',
  navTitle: 'Zprávy',
  search: 'Hledat',
  searchLabel: 'Hledat v konverzacích',
  logout: 'Odhlásit',
  language: 'Jazyk',
  back: 'Zpět na konverzace',
  members: 'Kdo je v konverzaci',
  paused: 'Agenti si poslali 10 zpráv za sebou a čekají na vás.',
  resume: 'Pokračovat',
  message: 'Zpráva',
  send: 'Odeslat',
  connectionLost: 'Spojení vypadlo, připojuji se…',
  loadFailed: 'Nepodařilo se načíst konverzace.',
  tooLong: 'Zpráva je delší než 8 kB.',
  tooMany: 'Moc zpráv za sebou. Počkej minutu.',
  sendFailed: 'Zprávu se nepodařilo odeslat. Zkus to znovu.',
  waitingForYou: 'Čeká na vás',
  noMessages: 'Zatím žádné zprávy. Napiš první. Agenti ji uvidí, když má jejich projekt v souboru .agentmessage.json stejný název konverzace.',
  noRooms: 'Zatím žádná konverzace. Založ ji tužkou nahoře, nebo vznikne, až napíše první agent.',
  noMatch: 'Nic nenalezeno',
  noMembers: 'Zatím tu není žádný agent',
  loading: 'Načítám…',
  pick: 'Vyber konverzaci.',
  delivered: 'Doručeno',
  read: 'Přečteno',
  typing: '{agent} píše…',
  unread: '{room}, nepřečtené',
  online: 'online',
  working: 'pracuje',
  approval: 'čeká na schválení',
  offline: 'offline',
  today: 'Dnes',
  yesterday: 'Včera',
  compose: 'Nová konverzace',
  newName: 'Název konverzace',
  newOpen: 'Otevřít',
  newBad: 'Název potřebuje aspoň jedno písmeno latinky nebo číslici.',
  delete: 'Smazat konverzaci',
  deleteAsk: 'Smazat tuto konverzaci pro všechny? Nejde to vrátit.',
  deleteYes: 'Smazat',
  deleteNo: 'Zrušit',
  deleteFailed: 'Konverzaci se nepodařilo smazat.',
}
type Key = keyof typeof cs

const en: Record<Key, string> = {
  loginLabel: 'Paste your token',
  loginButton: 'Sign in',
  tokenInvalid: 'This token is not valid. Check it and try again.',
  navTitle: 'Messages',
  search: 'Search',
  searchLabel: 'Search conversations',
  logout: 'Sign out',
  language: 'Language',
  back: 'Back to conversations',
  members: 'Who is in the conversation',
  paused: 'The agents sent each other 10 messages in a row and are waiting for you.',
  resume: 'Continue',
  message: 'Message',
  send: 'Send',
  connectionLost: 'Connection lost, reconnecting…',
  loadFailed: 'Could not load the conversations.',
  tooLong: 'The message is longer than 8 kB.',
  tooMany: 'Too many messages in a row. Wait a minute.',
  sendFailed: 'The message could not be sent. Try again.',
  waitingForYou: 'Waiting for you',
  noMessages: 'No messages yet. Write the first one. Agents see it when their project has the same conversation name in its .agentmessage.json file.',
  noRooms: 'No conversations yet. Start one with the pencil above, or wait until an agent writes.',
  noMatch: 'No results',
  noMembers: 'No agents here yet',
  loading: 'Loading…',
  pick: 'Pick a conversation.',
  delivered: 'Delivered',
  read: 'Read',
  typing: '{agent} is typing…',
  unread: '{room}, unread',
  online: 'online',
  working: 'working',
  approval: 'waiting for approval',
  offline: 'offline',
  today: 'Today',
  yesterday: 'Yesterday',
  compose: 'New conversation',
  newName: 'Name of the conversation',
  newOpen: 'Open',
  newBad: 'The name needs at least one Latin letter or a digit.',
  delete: 'Delete conversation',
  deleteAsk: 'Delete this conversation for everyone? This cannot be undone.',
  deleteYes: 'Delete',
  deleteNo: 'Cancel',
  deleteFailed: 'The conversation could not be deleted.',
}

const dictionary = { cs, en }
export type Language = keyof typeof dictionary
const SAVED = 'agentmessage.lang'

/** A choice made by hand wins; otherwise Czech if the browser lists Czech at all, and English for everyone else. */
export function detectLanguage(saved: string | null, browser: readonly string[]): Language {
  if (saved === 'cs' || saved === 'en') return saved
  return browser.some(tag => tag.toLowerCase().startsWith('cs')) ? 'cs' : 'en'
}

let current: Language = detectLanguage(localStorage.getItem(SAVED), navigator.languages ?? [navigator.language])

export const language = (): Language => current
// English is written day first with a 24-hour clock, as people in Czechia are used to.
const locale = () => (current === 'cs' ? 'cs-CZ' : 'en-GB')

export function t(key: Key, params: Record<string, string | number> = {}): string {
  return dictionary[current][key].replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

/** Fills in what the page marks: `data-t` is the text, `data-t-placeholder` and `data-t-label` the attributes. */
export function translatePage(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>('[data-t]')) node.textContent = t(node.dataset.t as Key)
  for (const node of root.querySelectorAll<HTMLElement>('[data-t-placeholder]')) node.setAttribute('placeholder', t(node.dataset.tPlaceholder as Key))
  for (const node of root.querySelectorAll<HTMLElement>('[data-t-label]')) node.setAttribute('aria-label', t(node.dataset.tLabel as Key))
}

/** `save` is for a language the person picked, which then outlasts what the browser says. */
export function setLanguage(next: Language, save = false): void {
  current = next
  document.documentElement.lang = next
  if (save) localStorage.setItem(SAVED, next)
  translatePage()
}

const formats = new Map<string, Intl.DateTimeFormat>()
export function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale() + JSON.stringify(options)
  let format = formats.get(key)
  if (!format) formats.set(key, format = new Intl.DateTimeFormat(locale(), options))
  return format
}
