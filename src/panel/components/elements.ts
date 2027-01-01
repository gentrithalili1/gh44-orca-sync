import { h } from '../dom'
import { icon, type IconName } from '../icons'

type ButtonInput = {
  key: string
  text: string
  onPress: () => void
  variant?: 'primary' | 'small' | 'link'
  isWide?: boolean
  isDisabled?: boolean
  returnFocusKey?: string
  attributes?: Record<string, string | null>
}

export function button({ variant = 'small', isWide, ...input }: ButtonInput): HTMLElement {
  return h({ ...input, tag: 'button', className: `button ${variant}${isWide ? ' wide' : ''}` })
}

type TextInput = { text: string; className?: string }

/** One line, cut with an ellipsis; the title holds the whole text. */
export const truncated = ({ text, className = '' }: TextInput): HTMLElement =>
  h({ tag: 'span', className: `truncated ${className}`.trim(), text, title: text })

export const paragraph = ({ text, className = '' }: TextInput): HTMLElement =>
  h({ tag: 'p', className, text })

export const hidden = (text: string): HTMLElement => h({ tag: 'span', className: 'visually-hidden', text })

type SectionInput = { key: string; title: string; count?: string; items: (HTMLElement | null)[] }

export function section({ key, title, count, items }: SectionInput): HTMLElement {
  const headingId = `heading-${key}`
  return h({
    tag: 'section',
    key: `section:${key}`,
    attributes: { 'aria-labelledby': headingId },
    children: [
      h({
        tag: 'div',
        className: 'section-heading',
        children: [
          h({ tag: 'h2', text: title, attributes: { id: headingId } }),
          count === undefined ? null : h({ tag: 'span', className: 'number', text: count })
        ]
      }),
      h({ tag: 'ul', children: items })
    ]
  })
}

type StackInput = { title: string; lines: HTMLElement[] }

export const stack = ({ title, lines }: StackInput): HTMLElement =>
  h({ tag: 'div', className: 'stack', children: [truncated({ text: title }), ...lines] })

type StatusIconInput = { name: IconName; tone: 'warning' | 'error' | 'quiet' }

export const statusIcon = ({ name, tone }: StatusIconInput): SVGSVGElement => icon({ name, className: tone })
