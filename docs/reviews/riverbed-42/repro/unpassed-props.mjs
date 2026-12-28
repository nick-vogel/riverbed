// Lists what issue 42 says must be gone from the app's own UI code:
//   - a component prop that no JSX in src/ passes
//   - a `??` fallback on a function whose return type is never null
// Usage, from the repo root: node docs/reviews/riverbed-42/repro/unpassed-props.mjs [checkout]
// Exits 1 when it finds any.
import path from 'node:path'
import { createRequire } from 'node:module'

const root = path.resolve(process.argv[2] ?? '.')
const ts = createRequire(path.join(root, 'package.json'))('typescript')
const parsed = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} })
const program = ts.createProgram(parsed.fileNames, parsed.options)
const checker = program.getTypeChecker()
const inScope = (f) => /\/src\/(app\/_frontend|components|providers)/.test(f.fileName) && !/\.test\.|\/components\/ui\//.test(f.fileName)
const files = program.getSourceFiles().filter((f) => f.fileName.startsWith(root + '/src/') && !/\.test\./.test(f.fileName))
const resolve = (s) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s)
const at = (n) => {
  const f = n.getSourceFile()
  return `${path.relative(root, f.fileName)}:${f.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
}

const passed = new Map()
const found = []
const visit = (n) => {
  if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
    const s = resolve(checker.getSymbolAtLocation(n.tagName))
    if (s) {
      const names = passed.get(s) ?? new Set()
      passed.set(s, names)
      for (const a of n.attributes.properties) {
        if (ts.isJsxSpreadAttribute(a)) for (const p of checker.getTypeAtLocation(a.expression).getProperties()) names.add(p.name)
        else names.add(a.name.getText())
      }
      if (ts.isJsxOpeningElement(n)) names.add('children')
    }
  }
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && ts.isCallExpression(n.left) && ts.isIdentifier(n.left.expression) && inScope(n.getSourceFile())) {
    const t = checker.getTypeAtLocation(n.left)
    const open = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter
    if (!(t.flags & open) && checker.getNonNullableType(t) === t) found.push(`fallback that cannot run  ${at(n)}  ${n.getText()}`)
  }
  ts.forEachChild(n, visit)
}
files.forEach((f) => visit(f))

for (const [s, names] of passed) {
  const d = s.declarations?.[0]
  if (!d || !inScope(d.getSourceFile())) continue
  const param = checker.getTypeOfSymbolAtLocation(s, d).getCallSignatures()[0]?.parameters[0]
  if (!param) continue
  for (const p of checker.getTypeOfSymbolAtLocation(param, d).getProperties()) {
    const pd = p.declarations?.[0]
    if (pd && inScope(pd.getSourceFile()) && !names.has(p.name)) found.push(`prop no caller passes     ${at(pd)}  ${s.name}.${p.name}`)
  }
}

found.sort().forEach((l) => console.log(l))
console.log(`${found.length} found`)
process.exit(found.length ? 1 : 0)
