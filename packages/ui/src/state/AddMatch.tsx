import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { AddMatchDialog } from '@/components/AddMatchDialog';

const AddMatchContext = createContext<(() => void) | null>(null);

/** Owns the one Add match dialog, so every page opens it in place instead of navigating to Matches. */
export function AddMatchProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const open = useMemo(() => () => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  return (
    <AddMatchContext.Provider value={open}>
      {children}
      {isOpen ? <AddMatchDialog onClose={close} /> : null}
    </AddMatchContext.Provider>
  );
}

/** Opens the Add match dialog over the current page. */
export function useAddMatch(): () => void {
  const open = useContext(AddMatchContext);
  if (!open) throw new Error('useAddMatch requires AddMatchProvider');
  return open;
}
