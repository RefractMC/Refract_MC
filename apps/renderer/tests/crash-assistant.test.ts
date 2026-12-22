import assert from 'node:assert/strict'
import test from 'node:test'
import { currentCrashReport, diagnoseCrash } from '../src/renderer/src/lib/crash-assistant.js'

test('only reports created during this launch are eligible', () => {
  const report = { modifiedAt: 200 }
  assert.equal(currentCrashReport(report, 100, 201), report)
  assert.equal(currentCrashReport(report, 201, 300), null)
  assert.equal(currentCrashReport(report, 100, 199), null)
  assert.equal(currentCrashReport(report, undefined, 300), null)
  assert.equal(currentCrashReport(null, 100, 300), null)
})

test('Fabric, Forge and NeoForge dependency errors expose only a mod ID for Browse', () => {
  for (const line of [
    "Mod 'Example' (example) 1.2 requires version 1.0 or later of Example API (example-api), which is missing!",
    "Mod 'Example' (example) 1.2 requires any version of example-api, which is missing!",
    'Mod example requires example-api 1.0 or above\n  Currently, example-api is not installed',
    "Mod ID: 'example-api', Requested by: 'example', Expected range: '[1,)', Actual version: '[MISSING]'",
  ]) {
    assert.deepEqual(diagnoseCrash('', ['Incompatible mods found!', line]), {
      kind: 'missing',
      dependency: 'example-api',
      action: 'search',
    })
  }
})

test('never search for a file path, loader or mismatched version', () => {
  for (const line of [
    "Mod 'X' requires any version of ../private, which is missing!",
    "Mod 'X' requires any version of fabricloader, which is missing!",
    "Mod 'X' requires version 1 of lib, but only the wrong version is present!",
    'Mod example requires lib 2.0\nCurrently, other is not installed',
  ])
    assert.notEqual(diagnoseCrash(line, []).action, 'search')
})

test('distinguishes opposite memory fixes and prioritizes a fresh report', () => {
  assert.equal(
    diagnoseCrash('java.lang.OutOfMemoryError: Java heap space', ['Incompatible mods found!']).kind,
    'heap'
  )
  assert.equal(
    diagnoseCrash('', [], 'Could not reserve enough space for object heap').kind,
    'reserve'
  )
  assert.equal(
    diagnoseCrash('', ['java.lang.OutOfMemoryError: unable to create native thread']).kind,
    'unknown'
  )
})

test('routes common failures to relevant actions without guessing from exit codes', () => {
  for (const [line, kind, action] of [
    ['java.lang.UnsupportedClassVersionError: Example', 'java', 'settings'],
    ['Unrecognized VM option Foo', 'arguments', 'settings'],
    ['GLFW error 65542: WGL', 'graphics', 'logs'],
    ['No space left on device', 'disk', 'folder'],
    ['Found duplicate mods:', 'duplicate', 'mods'],
    ['Incompatible mod set!', 'conflict', 'mods'],
    ['Caused by: org.spongepowered.asm.mixin.throwables.MixinApplyError', 'mixin', 'mods'],
    ['[INFO] Loading Mixin 0.8.5\nProcess exited with code 1', 'unknown', 'logs'],
    ['', 'unknown', 'logs'],
  ])
    assert.deepEqual(diagnoseCrash('', [line]), { kind, action })
})
