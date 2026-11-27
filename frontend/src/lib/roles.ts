import type { ProjectRole } from '../api/types'

export const ROLE_LABEL: Record<ProjectRole, string> = {
  VIEWER: 'Okuyucu',
  EDITOR: 'Düzenleyici',
  OWNER: 'Sahip',
}

export const ROLE_HINT: Record<ProjectRole, string> = {
  VIEWER: 'Tasarımı görür; Test Tool senaryolarını düzenleyip koşturabilir',
  EDITOR: 'Bileşen, arayüz, tip, versiyon ve sürümleri düzenler',
  OWNER: 'Ek olarak projeyi düzenler/siler ve üyeleri yönetir',
}

export const ROLES: ProjectRole[] = ['VIEWER', 'EDITOR', 'OWNER']

/** Bileşen, arayüz, tip, versiyon ve sürüm düzenleme yetkisi. */
export const canEditDesign = (role: ProjectRole | null | undefined) => role === 'EDITOR' || role === 'OWNER'

export const isOwner = (role: ProjectRole | null | undefined) => role === 'OWNER'

