/* themes.js — ست قوالب: لون مختلف + شكل مختلف، مش نفس التصميم بلون تاني. */

export const THEMES = {
  laqta: {
    id: 'laqta', name: 'سينما', design: 'poster', footSeq: ['full', 'half', 'off'],
    bg: '#02462E', ink: '#F6F1E4', accent: '#FEC700', accent2: '#5BE49B', panel: '#033A26',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'grid', decor: 'none', kicker: 'pill', headWeight: 800,
  },
  night: {
    id: 'night', name: 'شريط', design: 'ticker', footSeq: ['top', 'off', 'top'],
    bg: '#0B1020', ink: '#EDEDF6', accent: '#FF5A5F', accent2: '#7C5CFF', panel: '#141A30',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'rays', decor: 'rule', kicker: 'plain', headWeight: 700,
  },
  paper: {
    id: 'paper', name: 'مجلة', design: 'editorial', footSeq: ['card', 'off', 'card'],
    bg: '#F3EDE2', ink: '#1B1B1B', accent: '#B23A2E', accent2: '#1B1B1B', panel: '#E8DFD0',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'solid', decor: 'frame', kicker: 'plain', headWeight: 700, col: 'right',
  },
  neon: {
    id: 'neon', name: 'حركة', design: 'kinetic', footSeq: ['slit', 'off', 'slit'],
    bg: '#07080B', ink: '#F5F5F5', accent: '#C6FF00', accent2: '#FF2D95', panel: '#101216',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'dots', decor: 'band', kicker: 'pill', headWeight: 800,
  },
  sea: {
    id: 'sea', name: 'شبكة', design: 'swiss', footSeq: ['half', 'half', 'off'],
    bg: '#06323B', ink: '#EAF7F6', accent: '#7BE0D3', accent2: '#0E7C86', panel: '#0A4049',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'band', decor: 'none', kicker: 'plain', headWeight: 700, col: 'right',
  },
  clay: {
    id: 'clay', name: 'طين', design: 'clay', footSeq: ['card', 'card', 'card'],
    bg: '#2A1712', ink: '#F7E7D3', accent: '#E07A3F', accent2: '#C25B2A', panel: '#351D16',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
    bgKind: 'solid', decor: 'block', kicker: 'pill', headWeight: 800,
  },
};

export const THEME_ORDER = ['laqta', 'night', 'paper', 'neon', 'sea', 'clay'];

export function themeById(id){ return THEMES[id] || THEMES.laqta; }

/* بنحوّل القالب لشكل المواصفات */
export function themeToSpec(t){
  const x = themeById(t);
  return {
    bg: x.bg, ink: x.ink, accent: x.accent, accent2: x.accent2, panel: x.panel,
    display: x.display, text: x.text,
    bgKind: x.bgKind, decor: x.decor, kicker: x.kicker, headWeight: x.headWeight, col: x.col || 'center',
    design: x.design || '', footSeq: x.footSeq || null,
    id: x.id, name: x.name,
  };
}
