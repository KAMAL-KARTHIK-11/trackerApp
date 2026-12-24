import { useEffect } from 'react';

let openModalCount = 0;
let savedOverflow = '';

/**
 * Locks background document scrolling while one or more modals are open,
 * and reliably restores scrolling once the last modal closes or unmounts.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked || typeof document === 'undefined') return;

    if (openModalCount === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModalCount += 1;

    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = savedOverflow;
        savedOverflow = '';
      }
    };
  }, [locked]);
}
