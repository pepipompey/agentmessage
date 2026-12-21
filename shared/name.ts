/** Lower-case ASCII, at most 64 characters: what the server accepts as the name of a conversation or an agent. Empty when nothing is left. */
export function slug(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-').replace(/^-+/, '').slice(0, 64).replace(/-+$/, '')
}
