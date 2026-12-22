const PATHS = {
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M5 12l7 7 7-7',
  rotate: 'M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7',
  close: 'M6 6l12 12M18 6L6 18',
  grip: 'M4 8h16M4 12h16M4 16h16',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
}

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
)
