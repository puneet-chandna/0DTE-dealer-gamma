import { create } from 'zustand';

type Overlay = 'menu' | 'help' | null;

/** Which overlay is open. Only one can be, so it is one value. */
export const useOverlayStore = create<{ open: Overlay; show: (overlay: Overlay) => void }>()((set) => ({
  open: null,
  show: (open) => set({ open }),
}));
