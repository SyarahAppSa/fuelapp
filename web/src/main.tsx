import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource/ibm-plex-sans-arabic/400.css'
import '@fontsource/ibm-plex-sans-arabic/500.css'
import '@fontsource/ibm-plex-sans-arabic/600.css'
import '@fontsource/ibm-plex-sans-arabic/700.css'
import './ds/tokens.css'
import './ds/ds.css'
import './ds/shell.css'
import './ds/work.css'
import './index.css'
import './ds/pages-ops.css'
import './ds/list.css'
import './ds/detail.css'
import App from './App'
import { ToastProvider, applyTheme, readTheme } from './ds'

applyTheme(readTheme())

// staleTime: a list read a few seconds ago is not re-read when another page or widget mounts it (fewer requests against the
// per-account rate limit); every change invalidates the queries, so edits still show at once.
const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 5_000 } } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
