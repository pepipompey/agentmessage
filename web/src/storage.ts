/** What was stored under a name, or an empty object: somebody may have cleared it, or written nonsense there. */
export function stored<T>(name: string, where: Storage = localStorage): Record<string, T> {
  try {
    const value: unknown = JSON.parse(where.getItem(name) ?? '{}')
    return value && typeof value === 'object' ? value as Record<string, T> : {}
  } catch {
    return {}
  }
}

/** A full or forbidden storage costs only what a reload would have brought back. */
export function store(name: string, value: unknown, where: Storage = localStorage): void {
  try {
    where.setItem(name, JSON.stringify(value))
  } catch {}
}
