/**
 * Sistem senaryosu projeksiyonu.
 *
 * Sistem senaryosu adımları tarafsız bir mesaj akışıdır (Gönderen → Alıcı). Bir bileşen
 * kartında koşturulurken her adım o bileşenin gözünden yorumlanır:
 *   - gönderen = bileşen, alıcı simüle  → OUT (ajan bekler, link: alıcı)
 *   - alıcı = bileşen, gönderen simüle  → IN  (ajan enjekte eder, link: gönderen)
 *   - karşı taraf da aktif (gerçek)     → atlanır, iki gerçek bileşen doğrudan haberleşir
 *   - bileşen adımda yer almıyor        → atlanır
 */

export type StepDirection = 'OUT' | 'IN'

/** Proje genelinde bir mesajın gönderen/alıcı bilgisi. */
export type SystemMessageMeta = {
  id: number
  senderId: number
  receiverId: number
  serviceName: string
  messageName: string
}

export type SkipReason = 'real-peer' | 'not-involved' | 'missing-message'

export type ProjectedStep =
  | { runnable: true; direction: StepDirection; peerId: number }
  | { runnable: false; reason: SkipReason }

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  'real-peer': 'Karşı taraf da aktif — gerçek bileşenler doğrudan haberleşir',
  'not-involved': 'Bu bileşeni ilgilendirmiyor',
  'missing-message': 'Mesaj projede bulunamadı',
}

export function projectSystemStep(
  messageId: number | undefined,
  componentId: number,
  activeIds: readonly number[],
  meta: Record<number, SystemMessageMeta>,
): ProjectedStep {
  const m = messageId ? meta[messageId] : undefined
  if (!m) return { runnable: false, reason: 'missing-message' }
  if (m.senderId === componentId) {
    return activeIds.includes(m.receiverId)
      ? { runnable: false, reason: 'real-peer' }
      : { runnable: true, direction: 'OUT', peerId: m.receiverId }
  }
  if (m.receiverId === componentId) {
    return activeIds.includes(m.senderId)
      ? { runnable: false, reason: 'real-peer' }
      : { runnable: true, direction: 'IN', peerId: m.senderId }
  }
  return { runnable: false, reason: 'not-involved' }
}

/** Bileşen senaryosu adımının hangi peer ile konuştuğu (mesajın diğer ucu). */
export function peerOfMessage(messageId: number | undefined, componentId: number, meta: Record<number, SystemMessageMeta>) {
  const m = messageId ? meta[messageId] : undefined
  if (!m) return undefined
  if (m.senderId === componentId) return m.receiverId
  if (m.receiverId === componentId) return m.senderId
  return undefined
}
