import { useState } from 'react'
import { Viewer3D } from './components/Viewer3D'
import { FabricColorControl } from './components/FabricColorControl'
import { useT } from './i18n'

export function App() {
  const t = useT()
  const [fabricColor, setFabricColor] = useState('#ffffff')

  return (
    <div className="app">
      <aside className="panel">
        <h1 className="app-title">{t.appTitle}</h1>
        <section className="card">
          <h2 className="card-title">{t.fabricSection}</h2>
          <FabricColorControl value={fabricColor} onChange={setFabricColor} />
        </section>
      </aside>
      <main className="stage">
        <Viewer3D color={fabricColor} />
      </main>
    </div>
  )
}
