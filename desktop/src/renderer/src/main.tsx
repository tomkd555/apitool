import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { languageStore } from './i18n'
import { App } from './shell/App'
import './styles.css'

// The window starts in the stored language, so that no text shows in the other one first.
void languageStore.start().then(() =>
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
