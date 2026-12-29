'use client';
import { useSearchParams } from 'next/navigation';
import { WelfareBrand } from '@/components/branding/WelfareBrand';
export function AuthBrand({ children }: { children: React.ReactNode }) {
  return useSearchParams().get('product') === 'welfare' ? <WelfareBrand /> : children;
}
