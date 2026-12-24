// Everything a message carries goes in through textContent: it was written by somebody else's program.
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = text
  return node
}

export function keyed<T extends HTMLElement>(node: T, key: string): T {
  node.dataset.key = key
  return node
}

/** Brings the children of `target` to `wanted`, keeping those that stay, so nothing already on screen starts over. */
export function patch(target: HTMLElement, wanted: HTMLElement[], update: (kept: HTMLElement, fresh: HTMLElement) => void): void {
  const keys = new Set(wanted.map(node => node.dataset.key))
  for (const child of [...target.children] as HTMLElement[]) if (!keys.has(child.dataset.key)) child.remove()
  const drawn = new Map(([...target.children] as HTMLElement[]).map(child => [child.dataset.key, child]))
  wanted.forEach((fresh, i) => {
    const node = drawn.get(fresh.dataset.key) ?? fresh
    if (node !== fresh) update(node, fresh)
    if (target.children[i] !== node) target.insertBefore(node, target.children[i] ?? null)
  })
}

/** Brings over what is inside the link or button of a kept item, which itself stays because it may be in focus.
 *  Only what differs, or whatever moves in there would start over. */
export function refill(kept: HTMLElement, fresh: HTMLElement): void {
  const [had, has] = [kept.firstElementChild, fresh.firstElementChild]
  if (had && has && had.innerHTML !== has.innerHTML) had.replaceChildren(...has.childNodes)
}
