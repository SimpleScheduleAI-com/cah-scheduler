import { useRef } from "react";

/**
 * Where the keyboard is when a window opens and closes. Left alone, a window
 * opened without its own trigger starts on its first button, which in the shift
 * window is "Remove", and leaves the keyboard at the top of the page. This starts
 * on the heading and goes back to what opened the window.
 */
export function useHarmlessFocus() {
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<Element | null>(null);
  return {
    heading: { ref: heading, tabIndex: -1 },
    content: {
      onOpenAutoFocus: (e: Event) => {
        opener.current = document.activeElement;
        e.preventDefault();
        heading.current?.focus();
      },
      onCloseAutoFocus: (e: Event) => {
        e.preventDefault();
        if (opener.current instanceof HTMLElement) opener.current.focus();
      },
    },
  };
}
