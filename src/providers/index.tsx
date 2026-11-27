import React from 'react'

/**
 * Frontend provider shell. It wraps nothing today: the theme context that used
 * to live here had no consumer, and the live theme mechanism is `InitTheme`
 * plus `providers/Theme/shared.ts`. Kept as the single mount point so a future
 * provider has an obvious home.
 */
export const Providers: React.FC<{
  children: React.ReactNode
}> = ({ children }) => {
  return <>{children}</>
}
