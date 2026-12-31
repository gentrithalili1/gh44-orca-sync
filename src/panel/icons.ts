const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

const PATHS = {
  sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  bot: 'M5 8h14v11H5zM12 8V4M9 13v1M15 13v1M2 13v2M22 13v2',
  spark: 'm12 3 2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  notes: 'M5 4h14v16H5zM9 8h6M9 12h6M9 16h3',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6',
  chevron: 'm9 6 6 6-6 6',
  warning: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  branch: 'M6 4v16M6 14c8 0 12-2 12-7M18 4v3',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-4 4-6 8-6s8 2 8 6',
  image: 'M4 5h16v14H4zM8.5 10h.01M4 16l5-4 4 3 3-2 4 3'
} as const

export type IconName = keyof typeof PATHS

type IconInput = { name: IconName; size?: number; className?: string; label?: string }

export function icon({ name, size = 17, className = '', label }: IconInput): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg')
  const attributes = {
    class: `icon ${className}`.trim(),
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' })
  }
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value)
  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('d', PATHS[name])
  svg.append(path)
  if (label) {
    const title = document.createElementNS(SVG_NAMESPACE, 'title')
    title.textContent = label
    svg.prepend(title)
  }
  return svg
}
