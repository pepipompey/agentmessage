import type { AgentKind } from '../../shared/protocol'

declare const CUSTOM_AVATARS: Partial<Record<AgentKind, string>> | undefined

/** A file of your own from web/avatars/, put in at build time. */
export const customPicture = (kind: AgentKind): string | undefined =>
  typeof CUSTOM_AVATARS === 'undefined' ? undefined : CUSTOM_AVATARS?.[kind]

// Three little characters drawn for this project; none of them is anybody's logo or mascot.
// Constant markup only, nothing from a message or a name ever goes into it. `body` bobs and `eye` blinks while writing.
export const ART: Record<AgentKind, string> = {
  // An owl.
  claude: '<circle cx="20" cy="20" r="20" fill="#b9802a"/><g class="body"><path d="M10 11l5.5 4h9L30 11v15a10 10 0 0 1-20 0z" fill="#fff3da"/><circle class="eye" cx="15.5" cy="21" r="3.4" fill="#33240f"/><circle class="eye" cx="24.5" cy="21" r="3.4" fill="#33240f"/><path d="M18 26h4l-2 3.2z" fill="#e0912f"/></g>',
  // A robot with a visor.
  codex: '<circle cx="20" cy="20" r="20" fill="#157f72"/><g class="body"><path d="M20 8v5" stroke="#e8fffa" stroke-width="2"/><circle cx="20" cy="8" r="2.2" fill="#e8fffa"/><rect x="9" y="12" width="22" height="19" rx="6" fill="#e8fffa"/><rect x="12.5" y="17" width="15" height="8" rx="4" fill="#123f39"/><circle class="eye" cx="16.5" cy="21" r="1.9" fill="#7df0da"/><circle class="eye" cx="23.5" cy="21" r="1.9" fill="#7df0da"/></g>',
  // A floating jellyfish.
  antigravity: '<circle cx="20" cy="20" r="20" fill="#6750cf"/><g class="body"><path d="M10 21a10 10 0 0 1 20 0v3H10z" fill="#efeaff"/><path d="M13.5 24q-1.5 4 1 7M20 24q1.500 4 0 8M26.500 24q1.500 4-1 7" stroke="#efeaff" stroke-width="2" fill="none" stroke-linecap="round"/><circle class="eye" cx="16" cy="20" r="2.1" fill="#291d5e"/><circle class="eye" cx="24" cy="20" r="2.1" fill="#291d5e"/></g>',
}
