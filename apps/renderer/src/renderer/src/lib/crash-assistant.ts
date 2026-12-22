type Action = 'settings' | 'mods' | 'folder' | 'logs'

// Match concrete failure signatures, not exit codes or ordinary mod names.
// Only a bounded mod ID or a known signature reaches the summary.
const rules = [
  [
    'heap',
    'settings',
    /OutOfMemoryError:\s*(?:Java heap space|GC overhead limit exceeded|Metaspace)/i,
  ],
  [
    'reserve',
    'settings',
    /Could not reserve enough space for object heap|insufficient memory for the Java Runtime Environment|Invalid maximum heap size|Native memory allocation .* failed/i,
  ],
  [
    'java',
    'settings',
    /UnsupportedClassVersionError|Unsupported class file major version \d+|compiled by a more recent version of the Java Runtime/i,
  ],
  [
    'arguments',
    'settings',
    /Unrecognized VM option|Unrecognized option: -X|Improperly specified VM option/i,
  ],
  [
    'disk',
    'folder',
    /No space left on device|There is not enough space on the disk|Disk quota exceeded/i,
  ],
  [
    'graphics',
    'logs',
    /GLFW error 65542|GLFW error 65543|Failed to create (?:an? )?OpenGL context|Pixel format not accelerated/i,
  ],
  [
    'duplicate',
    'mods',
    /DuplicateModsFoundException|Found duplicate mods|Duplicate versions for mod ID|DuplicateModsException/i,
  ],
  [
    'conflict',
    'mods',
    /Incompatible mods found!|Incompatible mod set!|ModLoadingException: .* requires |but only the wrong version is present/i,
  ],
  [
    'mixin',
    'mods',
    /MixinApplyError|MixinTransformerError|Mixin apply for mod .* failed|InvalidMixinException|Critical injection failure/i,
  ],
] as const satisfies readonly (readonly [string, Action, RegExp])[]

export type CrashDiagnosis =
  | { kind: 'missing'; action: 'search'; dependency: string }
  | { kind: (typeof rules)[number][0]; action: Action }
  | { kind: 'unknown'; action: 'logs' }

const missingDependency = [
  // Fabric and Quilt loader explanations, with or without a friendly name.
  /\bMod [^\r\n]{1,160} requires [^\r\n]{0,180}?\bof (?:[^\r\n]{1,96}? \()?([a-z][a-z0-9_-]{1,63})\)?,? which is missing!/i,
  // Forge reports can wrap the installed version onto a second line.
  /\bMod [\w.-]+ requires ([a-z][a-z0-9_-]{1,63})\b[^\r\n]{0,120}\s*Currently, \1 is not installed/i,
  /Mod ID: ['"]([a-z][a-z0-9_-]{1,63})['"], Requested by: [^\r\n]{1,300}Actual version: '\[MISSING\]'/i,
]

export function diagnoseCrash(
  report: string,
  lines: readonly string[],
  error = ''
): CrashDiagnosis {
  // Prefer the report over incidental warnings earlier in the game console.
  for (const source of [report, error, lines.slice(-500).join('\n')]) {
    // oxlint-disable-next-line no-control-regex -- strip terminal color escapes in loader messages
    const text = source.slice(0, 256 * 1024).replace(/\u001b\[[0-9;]*m/g, '')
    for (const pattern of missingDependency) {
      const dependency = pattern.exec(text)?.[1]?.toLowerCase()
      if (!dependency) continue
      if (
        ['java', 'minecraft', 'forge', 'neoforge', 'fabricloader', 'quilt_loader'].includes(
          dependency
        )
      )
        return { kind: 'conflict', action: 'mods' }
      return { kind: 'missing', action: 'search', dependency }
    }
    for (const [kind, action, pattern] of rules) {
      if (pattern.test(text)) return { kind, action }
    }
  }
  return { kind: 'unknown', action: 'logs' }
}

// The native command returns the newest file on disk, even for exits that wrote no report.
export function currentCrashReport<T extends { modifiedAt: number }>(
  report: T | null,
  startedAt: number | undefined,
  exitedAt: number
): T | null {
  return report &&
    startedAt !== undefined &&
    report.modifiedAt >= startedAt &&
    report.modifiedAt <= exitedAt
    ? report
    : null
}
