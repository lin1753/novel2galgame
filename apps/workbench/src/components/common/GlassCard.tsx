import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface GlassCardProps {
  children: ReactNode
  className?: string
  hover?: boolean
  variant?: 'default' | 'ink'
}

export function GlassCard({
  children,
  className,
  hover = true,
  variant = 'default',
}: GlassCardProps) {
  return (
    <div
      className={cn(
        variant === 'ink'
          ? 'card-manga-ink'
          : hover
            ? 'card-manga-interactive'
            : 'card-manga',
        className,
      )}
    >
      {children}
    </div>
  )
}
