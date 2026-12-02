import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Light-novel book + sakura bookmark emblem replacing generic gradient squares */
export function StudioEmblem({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'w-8 h-8 rounded-lg bg-[#2575FC] border-[1.5px] border-[#1E243B] shadow-[2px_2px_0_#1E243B] flex items-center justify-center shrink-0 relative overflow-hidden',
        className,
      )}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19a1 1 0 0 1 1 1v17a1 1 0 0 1-1 1H7.5A2.5 2.5 0 0 1 5 18.5v-14Z"
          fill="#FFFFFF"
          stroke="#1E243B"
          strokeWidth="1.7"
        />
        <path d="M5 18.5A2 2 0 0 1 7 16.5h12.5" stroke="#1E243B" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M9 7.5h6M9 11h4.5" stroke="#2575FC" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M14.5 2v6.5l1.75-1.3L18 8.5V2" fill="#E84C88" stroke="#1E243B" strokeWidth="1.1" />
      </svg>
    </div>
  )
}

/** Tactile anime clapperboard diagonal bar */
export function ClapperStrip({
  variant = 'ink',
  className,
}: {
  variant?: 'ink' | 'sky'
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'h-2.5 w-full border-b-[1.5px] border-[#1E243B]',
        variant === 'sky' ? 'clapper-stripe-sky' : 'clapper-stripe',
        className,
      )}
    />
  )
}

/** Compact comic/light-novel index stamp pill */
export function MangaStamp({
  children,
  tone = 'sky',
  className,
}: {
  children: ReactNode
  tone?: 'sky' | 'sakura' | 'ink' | 'emerald'
  className?: string
}) {
  const toneClass =
    tone === 'sakura'
      ? 'bg-[#FFF0F5] text-[#BE185D] border-[#F472B6]'
      : tone === 'ink'
        ? 'bg-[#1E243B] text-white border-[#1E243B]'
        : tone === 'emerald'
          ? 'bg-emerald-50 text-emerald-700 border-emerald-400'
          : 'bg-[#EBF3FF] text-[#1D4ED8] border-[#93C5FD]'

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold tracking-tight whitespace-nowrap',
        toneClass,
        className,
      )}
    >
      {children}
    </span>
  )
}
