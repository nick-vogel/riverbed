// turndown-plugin-gfm ships no types and has no @types package (verified 404
// against the registry on 2026-07-25), so its module shape is declared here.
// The four exports are turndown plugins: functions handed to
// TurndownService#use that register rules on the service.
declare module 'turndown-plugin-gfm' {
  import type TurndownService from 'turndown'

  export const gfm: TurndownService.Plugin
  export const tables: TurndownService.Plugin
  export const strikethrough: TurndownService.Plugin
  export const taskListItems: TurndownService.Plugin
}
