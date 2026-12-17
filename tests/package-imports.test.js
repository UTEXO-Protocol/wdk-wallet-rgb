// The jest projects map '#rgb-lib' themselves (moduleNameMapper), so they never read package.json "imports": these
// cases keep the two in step, and check the targets exist, so the tests run what Bare and Node.js would load.
import { describe, expect, test } from '@jest/globals'
import { existsSync, readFileSync } from 'fs'

const root = new URL('..', import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))

const mapped = (name) => pkg.jest.projects.find(p => p.displayName === name).moduleNameMapper['^#rgb-lib$']
  .replace('<rootDir>/', './')

describe('package.json "imports" of #rgb-lib', () => {
  test('Bare (the "bare" condition, first) and every other runtime ("default") have a target that exists', () => {
    const targets = pkg.imports['#rgb-lib']
    expect(Object.keys(targets)).toEqual(['bare', 'default'])
    for (const target of Object.values(targets)) {
      expect(existsSync(new URL(target, root))).toBe(true)
    }
  })

  test('the jest projects map #rgb-lib to the same targets', () => {
    expect(mapped('bare')).toBe(pkg.imports['#rgb-lib'].bare)
    expect(mapped('node')).toBe(pkg.imports['#rgb-lib'].default)
  })
})
