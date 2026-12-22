import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import * as actions from './actions'
import { App } from './App'
import { useKuna } from './store'
import * as terminals from './terminals'

// handle for scripted runs (KUNA_AUTOMATION) and debugging from devtools
Object.assign(window, { kunaInternals: { store: useKuna, actions, terminals } })

// ⌘click on a web address in Kuna's own text (a reply, a rendered Markdown file, the review): your browser
document.addEventListener(
  'click',
  (ev) => {
    const href = ev.metaKey && ev.target instanceof Element ? ev.target.closest('a')?.href : undefined
    if (!href || !/^https?:/i.test(href)) return
    ev.preventDefault()
    ev.stopPropagation()
    window.open(href)
  },
  true
)

createRoot(document.getElementById('root')!).render(<App />)
