import React from 'react'
import { Composition } from 'remotion'

import { DURATION_IN_FRAMES, FPS, HEIGHT, WIDTH } from './constants'
import { Walkthrough } from './Walkthrough'

// TWO compositions, one per theme, rather than one composition driven by a
// render-time input prop. The theme travels in `defaultProps`, so each variant
// is selectable by id alone and a render cannot quietly produce the wrong
// palette because an input prop reached `renderMedia` but not
// `selectComposition`. Phase 4 lost a render to exactly that class of mistake
// (an option passed to one call and not the other), so the ids carry the
// difference instead of the call sites having to agree.
//
// The site picks between the two outputs at runtime from `data-theme`; see
// HeroVideo in src/components/MarketingBlocks.tsx.
export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="walkthrough-light"
        component={Walkthrough}
        defaultProps={{ theme: 'light' as const }}
        durationInFrames={DURATION_IN_FRAMES}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
      />
      <Composition
        id="walkthrough-dark"
        component={Walkthrough}
        defaultProps={{ theme: 'dark' as const }}
        durationInFrames={DURATION_IN_FRAMES}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
      />
    </>
  )
}
