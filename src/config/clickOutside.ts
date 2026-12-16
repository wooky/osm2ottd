import type { Attachment } from 'svelte/attachments'

/** Attachment that calls `onOutside` when the user clicks or taps outside the element. */
export function clickOutside(onOutside: () => void): Attachment<HTMLElement> {
  return (el) => {
    const onPointerDown = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) onOutside()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }
}
