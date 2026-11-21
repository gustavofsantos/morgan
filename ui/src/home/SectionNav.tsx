// The header's section switch, shared by Whiteboards and Knowledge. The current section is marked
// with aria-current; the other one is a button.
export type Section = 'whiteboards' | 'knowledge'

const LABELS: Record<Section, string> = { whiteboards: 'Whiteboards', knowledge: 'Knowledge' }

export function SectionNav({ current, onNavigate }: { current: Section; onNavigate: (section: Section) => void }) {
  return (
    <nav aria-label="Sections" className="home__sections">
      {(['whiteboards', 'knowledge'] as const).map((section) =>
        section === current ? (
          <span key={section} className="home__section" aria-current="page">{LABELS[section]}</span>
        ) : (
          <button key={section} type="button" className="home__section home__section--link" onClick={() => onNavigate(section)}>
            {LABELS[section]}
          </button>
        ),
      )}
    </nav>
  )
}
