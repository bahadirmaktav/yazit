/** YAZIT açık teması için ortak form / buton sınıfları (editör panelleri ve modallar). */

export const inputCls =
  'w-full h-10 bg-canvas border border-edge rounded-lg px-3 text-sm text-ink placeholder-ink-mute ' +
  'focus:outline-none focus:bg-white focus:border-brand-focus focus:ring-4 focus:ring-brand-focus/15 transition'

export const labelCls = 'block text-xs font-medium text-[#2a2e37] mb-1.5'

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-brand hover:bg-brand-hover ' +
  'text-white text-sm font-medium shadow-[0_8px_20px_-12px_rgba(46,42,120,0.8)] transition ' +
  'disabled:opacity-40 disabled:cursor-not-allowed'

export const btnDanger =
  'inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 ' +
  'text-white text-sm font-medium transition'

export const btnGhost =
  'inline-flex items-center justify-center h-9 px-3.5 rounded-lg text-sm font-medium text-ink-soft ' +
  'hover:text-ink hover:bg-canvas transition'

/** Küçük ikon butonu (düzenle / sil). */
export const iconBtn = 'p-1 rounded-md text-ink-mute hover:text-brand-focus hover:bg-brand-focus/10 transition'
export const iconBtnDanger = 'p-1 rounded-md text-ink-mute hover:text-rose-600 hover:bg-rose-50 transition'

/** Panel başlıklarındaki küçük büyük harfli etiket. */
export const sectionLabel = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-mute'

/** Kesikli "ekle" butonu. */
export const dashedAdd =
  'w-full flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#cfd3dc] ' +
  'text-ink-mute hover:text-brand-focus hover:border-brand-focus hover:bg-brand-focus/[0.04] transition-colors'

/** Radio / seçim grubu için segment butonu. */
export const segment = (active: boolean) =>
  `flex-1 h-8 rounded-md text-xs font-medium transition-colors ${
    active ? 'bg-white text-ink shadow-sm border border-edge' : 'text-ink-soft hover:text-ink'
  }`
export const segmentGroup = 'flex gap-1 p-1 rounded-lg bg-canvas border border-edge'

/**
 * Editör panellerinin başlık şeritleri — her panel kendi tonunda:
 * arayüz = çivit (brand), tipler = mor, canvas sekmeleri = gök, alt liste = camgöbeği.
 * `head`: şerit arka planı + alt çizgi + soldaki vurgu çubuğu, `tile`: ikon kutusu, `label`: başlık rengi.
 */
export const PANEL_TONE = {
  brand: {
    head: 'bg-[linear-gradient(90deg,rgba(46,42,120,0.09),rgba(46,42,120,0.025))] border-b border-brand/15 shadow-[inset_3px_0_0_#2e2a78]',
    tile: 'bg-brand text-white',
    label: 'text-brand',
  },
  violet: {
    head: 'bg-[linear-gradient(90deg,rgba(124,58,237,0.09),rgba(124,58,237,0.02))] border-b border-violet-500/15 shadow-[inset_3px_0_0_#7c3aed]',
    tile: 'bg-violet-600 text-white',
    label: 'text-violet-700',
  },
  sky: {
    head: 'bg-[linear-gradient(90deg,rgba(2,132,199,0.09),rgba(2,132,199,0.02))] border-b border-sky-500/15 shadow-[inset_3px_0_0_#0284c7]',
    tile: 'bg-sky-600 text-white',
    label: 'text-sky-700',
  },
  teal: {
    head: 'bg-[linear-gradient(90deg,rgba(13,148,136,0.09),rgba(13,148,136,0.02))] border-b border-teal-500/15 shadow-[inset_3px_0_0_#0d9488]',
    tile: 'bg-teal-600 text-white',
    label: 'text-teal-700',
  },
} as const

/** Başlık şeridindeki küçük ikon kutusu. */
export const panelTile = 'w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 shadow-sm'
/** Başlık şeridindeki etiket (sectionLabel'ın renkli hali). */
export const panelLabel = 'text-[11px] font-semibold uppercase tracking-[0.08em]'
