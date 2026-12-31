type Handlers = {
  onPress?: () => void
  onToggle?: (isChecked: boolean) => void
  onInput?: (value: string) => void
  onKeyDown?: (event: KeyboardEvent) => void
}

type ElementInput = Handlers & {
  tag: keyof HTMLElementTagNameMap
  className?: string
  /** Same key, same element: keeps focus and scroll through a render. */
  key?: string
  /** Where focus goes when this element had it and is gone. */
  returnFocusKey?: string
  text?: string
  title?: string
  isDisabled?: boolean
  isChecked?: boolean
  value?: string
  attributes?: Record<string, string | null>
  children?: (Element | null)[]
}

const handlersOf = new WeakMap<Element, Handlers>()

export function h(input: ElementInput): HTMLElement {
  const { tag, className, key, returnFocusKey, text, title, isDisabled, isChecked, value, attributes } = input
  const element = document.createElement(tag)
  if (className) element.className = className
  if (key) element.dataset.key = key
  if (returnFocusKey) element.dataset.returnFocus = returnFocusKey
  if (text !== undefined) element.textContent = text
  if (title) element.title = title
  // Not `disabled`: a disabled element loses focus in the middle of its own action.
  if (isDisabled) element.setAttribute('aria-disabled', 'true')
  for (const [name, content] of Object.entries(attributes ?? {})) {
    if (content !== null) element.setAttribute(name, content)
  }
  if (element instanceof HTMLButtonElement) element.type = 'button'
  if (element instanceof HTMLInputElement) {
    if (isChecked !== undefined) element.checked = isChecked
    if (value !== undefined) element.value = value
    if (value !== undefined && isDisabled) element.readOnly = true
  }
  element.append(...(input.children ?? []).filter((child) => child !== null))
  const { onPress, onToggle, onInput, onKeyDown } = input
  if (onPress || onToggle || onInput || onKeyDown) {
    handlersOf.set(element, { onPress, onToggle, onInput, onKeyDown })
  }
  return element
}

const keyOf = (node: Node | null): string | undefined =>
  node instanceof HTMLElement ? node.dataset.key : undefined

function patchElement({ current, next }: { current: Element; next: Element }): void {
  for (const name of current.getAttributeNames()) {
    if (!next.hasAttribute(name)) current.removeAttribute(name)
  }
  for (const { name, value } of next.attributes) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value)
  }
  if (current instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    current.checked = next.checked
    if (current.value !== next.value) current.value = next.value
  }
  const handlers = handlersOf.get(next)
  if (handlers) handlersOf.set(current, handlers)
  else handlersOf.delete(current)
  patchChildren({ parent: current, next: [...next.childNodes] })
}

/** Turns the children of `parent` into `next`, reusing what matches by key or by place. */
export function patchChildren({ parent, next }: { parent: Element; next: Node[] }): void {
  const keyed = new Map<string, ChildNode>()
  for (const child of parent.childNodes) {
    const key = keyOf(child)
    if (key) keyed.set(key, child)
  }
  let cursor = parent.firstChild
  for (const node of next) {
    const key = keyOf(node)
    const candidate = key ? keyed.get(key) : keyOf(cursor) ? null : cursor
    const match = candidate?.nodeName === node.nodeName ? candidate : null
    if (!match) {
      parent.insertBefore(node, cursor)
      continue
    }
    if (match === cursor) cursor = cursor.nextSibling
    else parent.insertBefore(match, cursor)
    if (match instanceof Element && node instanceof Element) patchElement({ current: match, next: node })
    else if (match.textContent !== node.textContent) match.textContent = node.textContent
  }
  while (cursor) {
    const rest = cursor.nextSibling
    cursor.remove()
    cursor = rest
  }
}

export function focusKey(key: string | undefined): boolean {
  if (!key) return false
  const element = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
  element?.focus()
  return element !== null
}

/** Runs a render and moves focus on when the focused element is gone afterwards. */
export function keepFocus({ render, fallbackKey }: { render: () => void; fallbackKey: string }): void {
  const before = document.activeElement
  const hadFocus = before instanceof HTMLElement && before !== document.body
  const key = keyOf(before)
  const returnKey = hadFocus ? before.dataset.returnFocus : undefined
  render()
  if (!hadFocus || before.isConnected) return
  if (!focusKey(key) && !focusKey(returnKey)) focusKey(fallbackKey)
}

type HandlerLookup = { event: Event; name: keyof Handlers }

function findHandlers({ event, name }: HandlerLookup): Handlers | null {
  let element = event.target instanceof Element ? event.target : null
  while (element) {
    const handlers = handlersOf.get(element)
    if (handlers?.[name]) return handlers
    element = element.parentElement
  }
  return null
}

/** One listener per event on the document, so reused elements never hold an old handler. */
export function listen(): void {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('[aria-disabled="true"]')) {
      event.preventDefault()
      return
    }
    findHandlers({ event, name: 'onPress' })?.onPress?.()
  })
  document.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'checkbox') return
    findHandlers({ event, name: 'onToggle' })?.onToggle?.(event.target.checked)
  })
  document.addEventListener('input', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type === 'checkbox') return
    findHandlers({ event, name: 'onInput' })?.onInput?.(event.target.value)
  })
  document.addEventListener('keydown', (event) => {
    findHandlers({ event, name: 'onKeyDown' })?.onKeyDown?.(event)
  })
}
