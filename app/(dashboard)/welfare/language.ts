'use client';
import { createContext, useContext } from 'react';
import { translator } from '@/lib/welfare/language';
export const Language = createContext(false);
export function useSwahili() {
  return useContext(Language);
}
export function useWords() {
  return translator(useContext(Language));
}
