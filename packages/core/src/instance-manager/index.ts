export type ModLoader = 'fabric' | 'forge' | 'quilt' | 'neoforge'

export interface InstalledMod {
  projectId: string
  versionId: string
  requiredProjectIds?: string[]
  versionName?: string
  name: string
  fileName: string
  fileSize: number
  loader: string
  gameVersion: string
  installedAt: string
  updatedAt?: string
  contentType?: 'mod' | 'resourcepack' | 'shader' | 'datapack'
  sha512?: string
  sha1?: string
  downloadUrl?: string
}

export interface Instance {
  id: string
  name: string
  folderName?: string   // human-readable folder on disk; falls back to id for legacy instances
  customPath?: string   // absolute path when user chose a non-default location
  playtimeLog?: Record<string, number>  // YYYY-MM-DD → seconds played that day
  minecraftVersion: string
  // Null explicitly clears a saved loader selection in JSON update patches.
  modLoader?: ModLoader | null
  modLoaderVersion?: string | null
  javaPath?: string
  javaArgs?: string
  memoryMb: number
  // Game window + hooks. Nullable so a patch can clear them — undefined keys are
  // dropped from the JSON patch and would leave the old value in place.
  resolutionWidth?: number | null   // custom game window size; both must be set to apply
  resolutionHeight?: number | null
  fullscreen?: boolean | null
  preLaunchCommand?: string | null  // run in the game dir before launch; a non-zero exit aborts
  postExitCommand?: string | null   // run in the game dir after the game exits
  iconPath?: string
  groupId?: string
  notes?: string | null // optional plain-text notes shown in instance settings
  lastPlayed?: string
  totalTimePlayed: number
  createdAt: string
  modUpdateLocks?: string[]
  mods?: InstalledMod[]
  isInstalled?: boolean
  pinned?: boolean
  externalGameDir?: string  // when set, launch uses this dir instead of the default managed path
  externalSource?: string   // human label, e.g. "Prism Launcher"
  // Modpack provenance — set when the instance was created from a modpack, so we
  // can detect and apply newer versions later.
  modpackSource?: 'modrinth' | 'curseforge' | 'ftb'
  modpackProjectId?: string  // Modrinth project id / CurseForge mod id / FTB pack id
  modpackVersionId?: string  // Modrinth version id / CurseForge file id / FTB version id
}

export interface DuplicateInstanceOptions {
  name?: string
  copyMods?: boolean
  copyConfiguration?: boolean
  copyResourcePacks?: boolean
  copyShaderPacks?: boolean
  copyDatapacks?: boolean
  copySaves?: boolean
  copyGameOptions?: boolean
  copyServers?: boolean
  copyScreenshots?: boolean
  keepPlaytime?: boolean
}

export type CreateInstanceInput = Omit<Instance, 'id' | 'createdAt' | 'totalTimePlayed' | 'mods' | 'isInstalled'> & { personalTemplateId?: string }

export function createInstance(input: CreateInstanceInput): Instance {
  return {
    ...input,
    id: crypto.randomUUID(),
    totalTimePlayed: 0,
    createdAt: new Date().toISOString(),
    mods: [],
    isInstalled: false,
  }
}
