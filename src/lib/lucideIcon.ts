import * as library from 'lucide-react'
import type { IconNode } from 'lucide-react'
import dynamicIconImports from 'lucide-react/dynamicIconImports'

/** What `createLucideIcon` needs to draw one icon: the library's own name for it, and its shapes. */
export type LucideIconShapes = { name: string; node: IconNode }

const pascalCase = (key: string) => key.replace(/(?:^|-)(\w)/g, (_match, first: string) => first.toUpperCase())

const keyByDisplayName = new Map<string, keyof typeof dynamicIconImports>()
for (const candidate of Object.keys(dynamicIconImports) as (keyof typeof dynamicIconImports)[]) {
  const displayName = pascalCase(candidate)
  // The first match: `ArrowDown01` is `arrow-down-0-1`, and `arrow-down-01` is its alias.
  if (!keyByDisplayName.has(displayName)) keyByDisplayName.set(displayName, candidate)
}

/**
 * The shapes of the icon an editor picked by name, or null when the name is no icon.
 *
 * ⚠ ON THE SERVER ONLY. This loads all of `lucide-react`, about 600 KB, so a component that
 * calls it puts the whole library back in the browser. `scripts/gate-icon-library.mjs` fails then.
 *
 * It asks the library twice. Its main entry knows every spelling an editor can use, such as
 * `AlertTriangle` for `TriangleAlert`, and gives a component, which does not show its shapes.
 * `lucide-react/dynamicIconImports` gives the shapes, under the icon's own name in kebab-case.
 * Not `lucide-react/dynamic`: it is marked `"use client"`, so the build writes a browser file
 * for every icon.
 */
export const resolveLucideIcon = async (name: string | null | undefined): Promise<LucideIconShapes | null> => {
  if (!name) return null
  // `hasOwn`, because every object answers to `constructor`. The library also exports things
  // that are not icons, such as `createLucideIcon`, and those have no display name.
  if (!Object.hasOwn(library, name)) return null
  const { displayName } = library[name as keyof typeof library] as { displayName?: string }
  const key = displayName ? keyByDisplayName.get(displayName) : undefined
  return key ? { name: key, node: (await dynamicIconImports[key]()).__iconNode } : null
}
