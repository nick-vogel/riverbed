import { useEffect, useRef, type RefObject } from 'react'

/**
 * Pick up text typed into a server-rendered field before React owned it.
 *
 * Hydration leaves that text in the field and does not copy it into state. A form
 * that reads its state then sees an empty field, and its next render clears what
 * the visitor typed. Put the returned ref on the input and pass its state setter.
 */
export function useEarlyText(setText: (text: string) => void): RefObject<HTMLInputElement | null> {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const typed = field.current?.value
    if (typed) setText(typed)
  }, [setText])
  return field
}
