export const isInput = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('input,textarea,select,[contenteditable=true]')
export function matchesKey(e: KeyboardEvent, binding: string) {
  if (!binding) return false
  const keys = binding.toLowerCase().split('+'),
    key = keys.at(-1)
  return (
    (e.key.toLowerCase() === key &&
      e.metaKey === keys.includes('meta') &&
      e.ctrlKey === keys.includes('ctrl') &&
      e.altKey === keys.includes('alt') &&
      e.shiftKey === keys.includes('shift')) ||
    (binding === 'Meta+=' && e.metaKey && e.key === '+')
  )
}
