import type { AgentKind } from '../../shared/protocol'

declare const CUSTOM_AVATARS: Partial<Record<AgentKind, string>> | undefined

/** A file of your own from web/avatars/, put in at build time. */
export const customPicture = (kind: AgentKind): string | undefined =>
  typeof CUSTOM_AVATARS === 'undefined' ? undefined : CUSTOM_AVATARS?.[kind]

// Light falls from the upper left on everything.
const ball = (id: string, stops: string[], cx = 35, cy = 28, r = 75) =>
  `<radialGradient id="am-${id}" cx="${cx}%" cy="${cy}%" r="${r}%">${stops.map((color, i) =>
    `<stop offset="${Math.round(100 * i / (stops.length - 1))}%" stop-color="${color}"/>`).join('')}</radialGradient>`

export const DEFS = `<svg id="art-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>${[
  ball('clay', ['#ffc3a0', '#e07a52', '#9c4327']),
  ball('owl', ['#fffaf0', '#f3d6a6', '#b98449']),
  ball('wing', ['#d9a266', '#8a5528']),
  ball('mint', ['#7fe3d0', '#1f9c8b', '#0b4f47']),
  ball('shell', ['#ffffff', '#e3efed', '#8fb3ae']),
  ball('glass', ['#3d6d68', '#0f2b28', '#061413']),
  ball('violet', ['#c3b2ff', '#7a5fe0', '#3b2794']),
  ball('jelly', ['#ffffff', '#ddd3ff', '#9c86ee'], 36, 24, 80),
  ball('pupil', ['#5a4636', '#1c120a'], 38, 34, 70),
  ball('beak', ['#ffc761', '#d9781c']),
].join('')}</defs></svg>`

/** For whoever wants quiet. */
export const MOON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.500 9.700A6 6 0 0 1 6.300 2.500a6 6 0 1 0 7.200 7.200z"/></svg>'

// Three little characters drawn for this project; none of them is anybody's logo or mascot.
// Constant markup only, nothing from a message or a name ever goes into it. `body` bobs and `eye` blinks while writing.
const disc = (fill: string) => `<circle cx="20" cy="20" r="20" fill="url(#am-${fill})"/>`
const floor = '<ellipse cx="20" cy="35.200" rx="10.500" ry="2.200" fill="#000" opacity=".22"/>'
const glint = (cx: number, cy: number, r: number) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" opacity=".9"/>`

export const ART: Record<AgentKind, string> = {
  // An owl.
  claude: disc('clay') + floor + '<g class="body">'
    + '<path d="M9.500 8.500c3 .2 5.500 1.8 7 3.500h7c1.500-1.700 4-3.300 7-3.500-.2 3-.3 5 .5 7.500C32.500 19 33 22 32 26c-1.500 6-6.500 9-12 9s-10.500-3-12-9c-1-4-.5-7 1-10 .8-2.500.7-4.500.5-7.500z" fill="url(#am-owl)"/>'
    + '<path d="M8.300 22c2 1.5 3.700 5 3.700 9.500-2.300-1.800-4-4.700-4.3-7.500zM31.700 22c-2 1.5-3.700 5-3.700 9.500 2.3-1.800 4-4.700 4.3-7.5z" fill="url(#am-wing)"/>'
    + [15.3, 24.7].map(x => `<circle cx="${x}" cy="19.800" r="5" fill="#000" opacity=".12"/><circle cx="${x}" cy="19.200" r="4.800" fill="url(#am-shell)"/>`
      + `<g class="eye"><circle cx="${x}" cy="19.400" r="2.700" fill="url(#am-pupil)"/>${glint(x - 0.9, 18.4, 0.85)}</g>`).join('')
    + '<path d="M17.700 23.300q2.3-1 4.600 0L20 27.200z" fill="url(#am-beak)"/></g>',
  // A robot with a visor.
  codex: disc('mint') + floor + '<g class="body">'
    + '<path d="M20 9v5" stroke="#cfe6e2" stroke-width="1.800"/><circle cx="20" cy="8.200" r="2.600" fill="url(#am-shell)"/>'
    + '<rect x="6.300" y="18.500" width="4" height="8" rx="2" fill="url(#am-shell)"/><rect x="29.700" y="18.500" width="4" height="8" rx="2" fill="url(#am-shell)"/>'
    + '<rect x="8.500" y="13" width="23" height="20.500" rx="8" fill="url(#am-shell)"/>'
    + '<rect x="11.500" y="17" width="17" height="10.500" rx="5" fill="url(#am-glass)"/>'
    + '<g class="eye"><ellipse cx="16.300" cy="22.200" rx="1.900" ry="2.300" fill="#7df0da"/><ellipse cx="23.700" cy="22.200" rx="1.900" ry="2.300" fill="#7df0da"/></g>'
    + '<path d="M13.500 19.600q3-2 8-1.600" stroke="#fff" stroke-width="1" stroke-linecap="round" fill="none" opacity=".45"/>'
    + '<path d="M13 15.400q4-1.8 9-1.4" stroke="#fff" stroke-width="1.400" stroke-linecap="round" fill="none"/></g>',
  // A floating jellyfish.
  antigravity: disc('violet') + floor + '<g class="body">'
    + '<path d="M13 23q-2 4.500 .8 8.500M17.500 24q1.700 4.500-.3 9M22.500 24q-1.700 4.500 .3 9M27 23q2 4.500-.8 8.500" stroke="url(#am-jelly)" stroke-width="2.300" fill="none" stroke-linecap="round"/>'
    + '<path d="M8.500 21.500C8.500 13.500 13.600 8 20 8s11.500 5.500 11.500 13.500c0 2.800-2 3.800-3.800 3.800-1.6 0-2.2-1-3.900-1s-2.2 1.2-3.8 1.2-2.100-1.200-3.800-1.2-2.300 1-3.9 1c-1.8 0-3.8-1-3.8-3.8z" fill="url(#am-jelly)"/>'
    + '<ellipse cx="14.800" cy="13.200" rx="4" ry="2.200" transform="rotate(-35 14.8 13.2)" fill="#fff" opacity=".85"/>'
    + '<g class="eye">' + [16, 24].map(x => `<ellipse cx="${x}" cy="19.500" rx="1.900" ry="2.400" fill="#2a1d63"/>${glint(x - 0.6, 18.6, 0.65)}`).join('') + '</g></g>',
}
