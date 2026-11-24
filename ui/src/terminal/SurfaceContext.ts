// Which xterm.js surface a terminal view builds. The real one lazy-loads xterm.js; stories and
// tests that do not need a canvas provide a stand-in.
import { createContext } from 'react'
import { loadRealSurface } from './loadSurface'
import type { LoadSurface } from './viewMachine'

export const SurfaceContext = createContext<LoadSurface>(loadRealSurface)
