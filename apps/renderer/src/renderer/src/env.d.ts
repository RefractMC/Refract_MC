/// <reference types="vite/client" />

import type { Instance, CreateInstanceInput } from '@refract/core'
import type { UpdateStatus } from './lib/update-status'

export interface NativeOperation {
  id: string
  instanceId: string | null
  instanceIds: string[]
  kind: 'launch' | 'install' | 'repair' | 'modpack' | 'mutation' | 'snapshot' | 'restore'
  state:
    | 'preparing'
    | 'installing'
    | 'running'
    | 'stopping'
    | 'recovering'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
  cancelRequested: boolean
  startedAt: string
  updatedAt: string
}

export interface ExternalInstance {
  source: 'prism' | 'multimc' | 'modrinth' | 'atlauncher' | 'curseforge' | 'gdlauncher'
  sourceName: string
  componentPreview?: {
    selected: string[]
    unhandled: string[]
    localPatches: string[]
    patchesUnreadable: boolean
  }
  name: string
  minecraftVersion: string
  modLoader?: string
  modLoaderVersion?: string
  instanceDir: string
  gameDir: string
}

declare global {
  const __APP_VERSION__: string
  const __APP_UPDATER_ENABLED__: boolean
  interface Window {
    // Injected natively, and only when the main window was created transparent.
    __REFRACT_THEME_AT_STARTUP__?: boolean
    __REFRACT_WINDOW_TRANSPARENT__?: boolean
    // Injected with the flag above where the platform offers a blur-behind material.
    __REFRACT_WINDOW_BLUR__?: boolean
    // Injected on Linux, where GTK draws the window's rounded corners under the page.
    __REFRACT_WINDOW_FRAME__?: boolean
    api: {
      operations: {
        list: () => Promise<NativeOperation[]>
        get: (operationId: string) => Promise<NativeOperation | null>
        cancel: (operationId: string) => Promise<void>
        recoveries: () => Promise<string[]>
        recover: (instanceId: string) => Promise<void>
        onChanged: (callback: (operation: NativeOperation) => void) => () => void
      }
      skins: {
        list: () => Promise<
          Array<{
            id: string
            name: string
            filename: string
            variant: 'classic' | 'slim'
            addedAt: string
          }>
        >
        browse: () => Promise<string | null>
        add: (
          name: string,
          sourcePath: string,
          variant: string
        ) => Promise<{
          id: string
          name: string
          filename: string
          variant: 'classic' | 'slim'
          addedAt: string
        }>
        delete: (id: string) => Promise<void>
        getPath: (filename: string) => Promise<string>
        getDataUrl: (filename: string) => Promise<string | null>
        fileToDataUrl: (fullPath: string) => Promise<string | null>
        apply: (skinId: string, accountUuid: string) => Promise<void>
      }
      system: {
        ramGb: () => Promise<number>
        localeTags: () => Promise<string[]>
        availableRamMb: () => Promise<number | null>
        accentColor: () => Promise<string | null>
        fontFamilies: () => Promise<string[]>
      }
      config: {
        onRecovery: (callback: () => void) => () => void
        get: () => Promise<{
          activeAccountId: string | null
          activeThemeId: string
          windowBounds: { width: number; height: number; x?: number; y?: number }
          defaultMemoryMb: number
          onboardingDone: boolean
          minimizeToTray?: boolean
          startMinimized?: boolean
          launchMinimizesToTray?: boolean
          reopenOnGameExit?: boolean
          windowTransparency?: boolean
          showCat?: boolean
          analyticsEnabled?: boolean
          analyticsNoticeShown?: boolean
          migrationNotice120Shown?: boolean
          disableDiscordPresence?: boolean
          systemRamGb?: number
          curseforgeApiKey?: string
          curseforgeApiKeyConfigured?: boolean
          storageRecoveryWarnings?: string[]
          accounts: Array<{
            uuid: string
            username: string
            type: 'microsoft' | 'offline' | 'yggdrasil'
            expiresAt?: number
            yggdrasilServer?: string
            canManageContent: boolean
            canPlayMinecraft: boolean
            licenseStatus: 'verified' | 'guest'
            needsReauth?: boolean
          }>
        }>
        /** Resolves with the committed configuration; a failed write rejects. */
        set: (key: string, value: unknown) => ReturnType<Window['api']['config']['get']>
      }
      analytics: {
        track: (name: string, params?: Record<string, string | number>) => void
      }
      log: {
        write: (entry: {
          level: 'info' | 'warn' | 'error'
          source: string
          message: string
          stack?: string
        }) => void
        read: (limit?: number) => Promise<
          Array<{
            time: string
            level: 'info' | 'warn' | 'error'
            source: string
            message: string
            stack?: string
          }>
        >
        clear: () => Promise<void>
      }
      auth: {
        accounts: () => Promise<
          Array<{
            uuid: string
            username: string
            type: 'microsoft' | 'offline' | 'yggdrasil'
            expiresAt?: number
            yggdrasilServer?: string
            canManageContent: boolean
            canPlayMinecraft: boolean
            licenseStatus: 'verified' | 'guest'
            needsReauth?: boolean
          }>
        >
        /** False only for expired credentials; other failures reject with a typed RefractError. */
        validate: (uuid: string) => Promise<boolean>
        active: () => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        } | null>
        microsoftBegin: () => Promise<{
          deviceCode: string
          userCode: string
          verificationUri: string
          expiresIn: number
          interval: number
          message: string
        }>
        microsoftComplete: (deviceCode: string) => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        }>
        createOffline: (username: string) => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        }>
        renameOffline: (
          uuid: string,
          username: string
        ) => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        }>
        setActive: (uuid: string) => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        }>
        logout: (uuid: string) => Promise<void>
        fetchSkinTextureUrl: (uuid: string) => Promise<string | null>
        browseSkin: () => Promise<string | null>
        uploadSkin: (uuid: string, imagePath: string, variant: 'classic' | 'slim') => Promise<void>
        fetchCapes: (uuid: string) => Promise<
          Array<{
            id: string
            state: string
            url: string
            alias: string
            dataUrl?: string
            isRender?: boolean
          }>
        >
        setCape: (uuid: string, capeId: string | null) => Promise<void>
        yggdrasilLogin: (
          serverUrl: string,
          username: string,
          password: string
        ) => Promise<{
          uuid: string
          username: string
          type: 'microsoft' | 'offline' | 'yggdrasil'
          expiresAt?: number
          yggdrasilServer?: string
          canManageContent: boolean
          canPlayMinecraft: boolean
          licenseStatus: 'verified' | 'guest'
          needsReauth?: boolean
        }>
      }
      theme: {
        setStartupBackground: (id: string, background: string) => Promise<void>
        list: () => Promise<import('@/lib/theme-types').ThemeDefinition[]>
        install: (sourcePath: string) => Promise<import('@/lib/theme-types').ThemeDefinition>
        delete: (fileName: string) => Promise<void>
        browseBackgroundImage: () => Promise<string | null>
      }
      updater: {
        status: () => Promise<UpdateStatus>
        onChanged: (cb: (status: UpdateStatus) => void) => () => void
        check: () => Promise<{ available: boolean; version?: string }>
        onAvailable: (cb: (v: { version: string }) => void) => () => void
        onProgress: (cb: (v: { percent: number }) => void) => () => void
        onDownloaded: (cb: () => void) => () => void
        // Native installation owns restart and cleanup even if this renderer disconnects.
        install: () => Promise<void>
        download: () => Promise<void>
      }
      launcher: {
        deleteAll: (options: {
          deleteAccounts: boolean
          unlinkExternalInstances: boolean
        }) => Promise<{ retainedInstances: number; accountsRemoved: boolean }>
      }
      instance: {
        list: () => Promise<Instance[]>
        getById: (id: string) => Promise<Instance | null>
        listTemplates: () => Promise<Array<{ id: string; name: string }>>
        saveTemplate: (
          instanceId: string,
          name: string,
          options: boolean,
          packs: boolean,
          servers: boolean
        ) => Promise<void>
        create: (input: CreateInstanceInput) => Promise<Instance>
        update: (id: string, patch: Partial<Instance>) => Promise<Instance>
        delete: (id: string) => Promise<void>
        openFolder: (id: string) => Promise<void>
        browseFolder: () => Promise<string | null>
        export: (id: string) => Promise<string | null>
        exportMrpack: (id: string, fileName?: string) => Promise<string | null>
        duplicate: (
          id: string,
          options?: import('@refract/core').DuplicateInstanceOptions
        ) => Promise<import('@refract/core').Instance | null>
        snapshots: (instanceId: string) => Promise<import('@/lib/api').InstanceSnapshot[]>
        restoreSnapshot: (
          instanceId: string,
          snapshotId: string
        ) => Promise<import('@refract/core').Instance>
        deleteSnapshot: (instanceId: string, snapshotId: string) => Promise<void>
        previewMultiMc: () => Promise<ExternalInstance | null>
        importMultiMc: () => Promise<import('@refract/core').Instance | null>
        scanExternal: () => Promise<ExternalInstance[]>
        scanExternalFolder: () => Promise<ExternalInstance[]>
        linkExternal: (ext: ExternalInstance) => Promise<import('@refract/core').Instance>
        importExternal: (ext: ExternalInstance) => Promise<import('@refract/core').Instance>
      }
      window: {
        quit: (skipUpdate?: boolean) => Promise<void>
        restart: () => Promise<void>
        setTrayLabels: (labels: { show: string; quit: string }) => Promise<void>
        onError: (
          callback: (kind: 'window' | 'tray' | 'settings' | 'busy' | 'updater') => void
        ) => () => void
        minimize: () => void
        maximize: () => void
        close: () => void
        forceClose: () => void
        startDragging: () => void
        startResizeDragging: (
          direction:
            | 'East'
            | 'North'
            | 'NorthEast'
            | 'NorthWest'
            | 'South'
            | 'SouthEast'
            | 'SouthWest'
            | 'West'
        ) => void
        isMaximized: () => Promise<boolean>
        onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void
        transparencyActive: () => boolean
        blurAvailable: () => boolean
        setBackdrop: (blur: boolean, dark: boolean) => Promise<void>
        /** RGB under each rounded window corner, clockwise from the top left; null leaves one clear. */
        setFrameCorners: (
          corners: Array<[number, number, number] | null>,
          cross: [number, number, number]
        ) => Promise<void>
        /** True where the native frame draws the close button's hover. */
        drawsCloseHover: () => boolean
        /** The hovered close button's width and height, or null when the pointer leaves. */
        setCloseHover: (size: [number, number] | null) => Promise<void>
        /** Pixels the native frame rounds the window's corners by, 0 when it is square. */
        cornerRadius: () => Promise<number>
        onCornerRadiusChange: (callback: (radius: number) => void) => () => void
      }
      activity: {
        list: () => Promise<Array<{ id: string; label: string; ts: number }>>
        add: (label: string) => Promise<{ id: string; label: string; ts: number }>
      }
      news: {
        list: () => Promise<
          Array<{
            title: string
            summary: string
            imageUrl: string | null
            url: string
            publishedAt?: string | null
          }>
        >
        open: (url: string) => Promise<void>
      }
      discord: {
        openInvite: () => Promise<void>
      }
      external: {
        open: (url: string) => Promise<void>
      }
      creator: {
        status: () => Promise<import('@/lib/api').CreatorStatus>
        connectFromFile: () => Promise<import('@/lib/api').CreatorConnection | null>
        disconnect: () => Promise<void>
        publish: (
          input: import('@/lib/api').CreatorPublishInput
        ) => Promise<import('@/lib/api').CreatorPublishResult>
        onProgress: (cb: (data: { step: string; percent: number }) => void) => () => void
      }
      modrinth: {
        search: (
          query: string,
          gameVersion?: string,
          loader?: string,
          category?: string,
          limit?: number,
          offset?: number
        ) => Promise<import('@refract/core').ModrinthSearchResult>
        searchContent: (
          opts: import('@refract/core').ModrinthSearchOptions
        ) => Promise<import('@refract/core').ModrinthSearchResult>
        versions: (
          projectId: string,
          gameVersion?: string,
          loader?: string
        ) => Promise<import('@refract/core').ModrinthVersion[]>
        install: (
          instanceId: string,
          projectId: string,
          projectName: string,
          versionId?: string
        ) => Promise<{
          mod: import('@refract/core').InstalledMod
          installStats?: import('@/lib/api').InstallStats
        }>
        uninstall: (instanceId: string, projectId: string) => Promise<void>
        gameVersions: () => Promise<import('@refract/core').ModrinthGameVersion[]>
        contentInstall: (
          instanceId: string,
          projectId: string,
          projectName: string,
          contentType: string,
          versionId?: string
        ) => Promise<void>
        setUpdateLock: (instanceId: string, projectId: string, locked: boolean) => Promise<void>
        checkModUpdates: (
          instanceId: string,
          force?: boolean
        ) => Promise<
          Array<{
            filename: string
            projectId: string
            latestVersionId: string
            latestVersionName: string
            latestFilename: string
            downloadUrl: string
            latestSha512: string
            latestSha1?: string
            hasUpdate: boolean
            updateLocked: boolean
            requiredProjectIds?: string[] | null
            contentType: string
          }>
        >
        applyModUpdates: (
          instanceId: string,
          updates: Array<{
            filename: string
            projectId: string
            downloadUrl: string
            newFilename: string
            requiredProjectIds?: string[] | null
            latestVersionId: string
            latestVersionName: string
            sha512: string
            sha1?: string
            contentType?: string
          }>
        ) => Promise<Array<{ filename: string; success: boolean; error?: string }>>
      }
      modpack: {
        install: (
          name: string,
          projectId: string,
          versionId?: string
        ) => Promise<import('@refract/core').Instance>
        openFileDialog: () => Promise<string | null>
        installFromFile: (
          filePath: string,
          name?: string,
          importId?: string,
          minecraftVersion?: string
        ) => Promise<import('./lib/file-import').FileImportResult>
        checkUpdate: (
          instanceId: string
        ) => Promise<{ hasUpdate: boolean; latestVersionId: string; latestName: string } | null>
        update: (instanceId: string) => Promise<void>
        onProgress: (
          cb: (data: { projectId: string; step: string; percent: number }) => void
        ) => () => void
        onDone: (
          cb: (data: {
            projectId: string
            instanceId?: string
            error?: string
            stats?: import('@/lib/api').InstallStats
          }) => void
        ) => () => void
      }
      mods: {
        scan: (instanceId: string) => Promise<{
          scannedMods: number
          complete: boolean
          findings: Array<{
            id: string
            severity: string
            code: string
            filename: string
            evidence: string
          }>
        }>
        list: (instanceId: string) => Promise<
          Array<{
            filename: string
            displayName: string
            type: 'mod' | 'resourcepack' | 'shader' | 'datapack'
            enabled: boolean
            sizeKb: number
            iconDataUrl?: string
          }>
        >
        verify: (
          instanceId: string,
          repair?: boolean
        ) => Promise<
          Array<{
            projectId: string
            name: string
            fileName: string
            status: 'ok' | 'missing' | 'corrupt' | 'unverifiable'
            repaired?: boolean
            error?: string
          }>
        >
        planDeps: (payload: unknown) => Promise<import('@refract/core').ResolvedDep[]>
        toggle: (instanceId: string, filename: string, type: string) => Promise<void>
        delete: (instanceId: string, filename: string, type: string) => Promise<void>
        installLocal: (instanceId: string, srcPath: string) => Promise<string>
        profilesList: (
          instanceId: string
        ) => Promise<Array<{ id: string; name: string; enabledFiles: string[] }>>
        profilesSave: (
          instanceId: string,
          name: string,
          enabledFiles: string[]
        ) => Promise<{ id: string; name: string; enabledFiles: string[] }>
        profilesApply: (instanceId: string, profileId: string) => Promise<void>
        profilesDelete: (instanceId: string, profileId: string) => Promise<void>
        profilesRename: (
          instanceId: string,
          profileId: string,
          newName: string
        ) => Promise<{ id: string; name: string; enabledFiles: string[] }>
      }
      java: {
        managedList: () => Promise<import('@refract/core').JavaInstallation[]>
        requiredFor: (mcVersion: string) => Promise<number>
        ensureFor: (mcVersion: string) => Promise<number>
        download: (major: number) => Promise<import('@refract/core').JavaInstallation>
        delete: (major: number) => Promise<void>
        browseExe: () => Promise<string | null>
        addCustom: (javaPath: string) => Promise<import('@refract/core').JavaInstallation>
        removeCustom: (javaPath: string) => Promise<void>
        onProgress: (
          cb: (data: {
            major: number
            step: string
            percent: number
            state: 'running' | 'succeeded' | 'failed'
          }) => void
        ) => () => void
      }
      friends: {
        list: () => Promise<
          Array<{ uuid: string; username: string; addedAt: number; note?: string }>
        >
        add: (
          username: string
        ) => Promise<{ uuid: string; username: string; addedAt: number; note?: string }>
        remove: (uuid: string) => Promise<void>
        updateNote: (uuid: string, note: string) => Promise<void>
      }
      mc: {
        versions: () => Promise<import('@refract/core').MinecraftVersion[]>
        forgeVersions: (mcVersion: string) => Promise<{ versions: string[]; recommended?: string }>
        neoforgeVersions: (mcVersion: string) => Promise<string[]>
        fabricVersions: (mcVersion: string) => Promise<string[]>
        quiltVersions: (mcVersion: string) => Promise<string[]>
        cancelInstall: (instanceId?: string) => Promise<void>
        java: () => Promise<import('@refract/core').JavaInstallation[]>
        isRunning: (instanceId: string) => Promise<boolean>
        install: (
          instanceId: string,
          versionId: string,
          versionUrl: string,
          modLoader?: string,
          modLoaderVersion?: string
        ) => Promise<import('@/lib/api').InstallStats>
        repair: (instanceId: string) => Promise<import('@/lib/api').InstallStats>
        launch: (
          instanceId: string,
          quickPlay?: { kind: 'server'; address: string } | { kind: 'world'; name: string },
          offline?: boolean
        ) => Promise<void>
        stop: (instanceId: string) => Promise<void>
        crashReport: (
          instanceId: string
        ) => Promise<{ text: string; filename: string; path: string; modifiedAt: number } | null>
        previewLog: (
          instanceId: string,
          source: 'latest' | 'crash' | 'launcher'
        ) => Promise<{ previewId: string; text: string; truncated: boolean }>
        discardLogPreview: (previewId: string) => Promise<void>
        uploadLog: (previewId: string) => Promise<string>
        importWorld: (instanceId: string) => Promise<string | null>
        createShortcut: (
          instanceId: string,
          label: string,
          quickPlay?: { kind: 'server'; address: string } | { kind: 'world'; name: string }
        ) => Promise<string>
        copyGameOptions: (
          fromId: string,
          toId: string,
          includeServers?: boolean
        ) => Promise<string[]>
        worlds: (
          instanceId: string
        ) => Promise<Array<{ name: string; lastModified: number; sizeKb: number }>>
        deleteWorld: (instanceId: string, worldName: string) => Promise<void>
        screenshots: (
          instanceId: string
        ) => Promise<
          Array<{ filename: string; sizeKb: number; timestamp: number; dataUrl: string | null }>
        >
        openScreenshot: (instanceId: string, filename: string) => Promise<void>
        screenshotFull: (instanceId: string, filename: string) => Promise<string | null>
        renameScreenshot: (instanceId: string, filename: string, newName: string) => Promise<string>
        deleteScreenshot: (instanceId: string, filename: string) => Promise<void>
        servers: (instanceId: string) => Promise<
          Array<{
            name: string
            ip: string
            icon?: string
            linked?: boolean
            linkId?: string
            minecraftVersion?: string
            updatedAt?: number
          }>
        >
        linkedServers: (instanceId: string) => Promise<
          Array<{
            id: string
            name: string
            ip: string
            minecraftVersion?: string
            updatedAt: number
          }>
        >
        linkServer: (
          instanceId: string,
          server: { id?: string; name: string; ip: string; minecraftVersion?: string }
        ) => Promise<{
          id: string
          name: string
          ip: string
          minecraftVersion?: string
          updatedAt: number
        }>
        unlinkServer: (instanceId: string, id: string) => Promise<void>
        pingServer: (
          ip: string
        ) => Promise<{ online: number; max: number; latencyMs: number } | null>
        backupWorld: (instanceId: string, worldName: string) => Promise<string | null>
        onProgress: (
          cb: (data: {
            instanceId: string
            step: string
            current: number
            total: number
            percent: number
          }) => void
        ) => () => void
        onLog: (
          cb: (data: { instanceId: string; line: string; stream: string }) => void
        ) => () => void
        onExit: (
          cb: (data: { instanceId: string; code: number | null; error?: string }) => void
        ) => () => void
      }
      curseforge: {
        projectDetail: (modId: number) => Promise<import('@refract/core').CFProjectDetail>
        searchMods: (
          query?: string,
          gameVersion?: string,
          loader?: string,
          pageSize?: number,
          index?: number
        ) => Promise<import('@refract/core').CFSearchResult>
        searchModpacks: (
          query?: string,
          gameVersion?: string,
          pageSize?: number,
          index?: number
        ) => Promise<import('@refract/core').CFSearchResult>
        files: (
          modId: number,
          gameVersion?: string,
          loader?: string
        ) => Promise<import('@refract/core').CFFile[]>
        install: (
          instanceId: string,
          modId: number,
          fileId: number,
          displayName: string
        ) => Promise<{ mod: unknown; installStats?: import('@/lib/api').InstallStats }>
        installBlocked: (
          instanceId: string,
          modId: number,
          fileId: number,
          mod: Record<string, unknown>
        ) => Promise<{ mod: unknown; installStats?: import('@/lib/api').InstallStats }>
        blockedCancel: (modId: number, fileId: number) => Promise<void>
        onBlockedProgress: (
          cb: (data: { modId: number; fileId: number; step: string; secondsLeft?: number }) => void
        ) => () => void
        installModpack: (
          name: string,
          modId: number,
          fileId: number
        ) => Promise<import('@refract/core').Instance>
      }
      ftb: {
        search: (query?: string, limit?: number) => Promise<import('@refract/core').FtbModpack[]>
        modpack: (id: number) => Promise<import('@refract/core').FtbModpack>
        installModpack: (
          name: string,
          packId: number,
          versionId: number
        ) => Promise<import('@refract/core').Instance>
      }
    }
  }
}
