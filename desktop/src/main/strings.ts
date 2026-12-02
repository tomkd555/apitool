import type { Language } from '../shared/language'

/** The strings the main process shows itself: the context menu, the file type names and the untitled name. */
export interface MainStrings {
  cut: string
  copy: string
  paste: string
  allFiles: string
  untitled: string
}

const STRINGS: Record<Language, MainStrings> = {
  ja: { cut: '切り取り(&T)', copy: 'コピー(&C)', paste: '貼り付け(&P)', allFiles: 'すべてのファイル', untitled: '無題' },
  en: { cut: 'Cu&t', copy: '&Copy', paste: '&Paste', allFiles: 'All files', untitled: 'Untitled' }
}

export const mainStrings = (language: Language): MainStrings => STRINGS[language]
