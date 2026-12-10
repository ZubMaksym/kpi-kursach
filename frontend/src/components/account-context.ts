'use client';

import { createContext, useContext } from 'react';
import type { User } from '@/lib/api';

export const AccountContext = createContext<{
  user: User;
  setUser: (user: User) => void;
  invalidateSession: () => void;
} | null>(null);

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) throw new Error('Account context is unavailable.');
  return context;
}
