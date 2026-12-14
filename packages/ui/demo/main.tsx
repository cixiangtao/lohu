import { createRoot } from 'react-dom/client'
import { Gallery } from './gallery.js'
import '../src/styles.css'
import './gallery.css'

createRoot(document.getElementById('root')!).render(<Gallery />)
