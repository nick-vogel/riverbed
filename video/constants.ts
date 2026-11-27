// Shared by Root.tsx and Walkthrough.tsx — kept in its own module so neither
// imports the other, avoiding a circular-import temporal-dead-zone error
// (Root.tsx imports the Walkthrough component; Walkthrough.tsx needs the
// duration to compute scene length; each importing directly from the other
// crashes with "Cannot access 'DURATION_IN_FRAMES' before initialization").

// 270 frames @ 30fps = 9s. Phase 5 re-skin: Nick tightened the loop to a
// 3-beat signature flow (open article -> save-with-why -> mark read), all real
// /demo UI, no fabricated add/delete overlays. (Was 450/15s across 5 scenes on
// the pre-redesign palette.)
export const FPS = 30
export const DURATION_IN_FRAMES = 270
export const WIDTH = 1280
export const HEIGHT = 720
