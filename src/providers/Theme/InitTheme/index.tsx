import React from 'react'

import { themeLocalStorageKey } from '../shared'

export const InitTheme: React.FC = () => {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `
  (function () {
    var theme = null
    try {
      theme = window.localStorage.getItem('${themeLocalStorageKey}')
    } catch (e) {
      // Storage can be blocked. The page stays invisible until a theme is set below.
    }

    if (theme !== 'light' && theme !== 'dark') {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    document.documentElement.setAttribute('data-theme', theme)
  })();
  `,
      }}
      id="theme-script"
    />
  )
}
