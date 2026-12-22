import { ModScannerPanel } from './ModScannerPanel'
import { useState, useEffect, useCallback, useRef, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  api,
  onExportProgress,
  pickModFiles,
  supportsFilePicker,
  type QuickPlayTarget,
} from '@/lib/api'
import { compressImage } from '@/lib/image'
import { getFilePath } from '@/lib/file-path'
import type { Instance } from '@refract/core'
import { useT, type T } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { RowsSkeleton } from '@/components/ui/Skeleton'

type ContentType = 'mod' | 'resourcepack' | 'shader' | 'datapack'
type ContentEntry = {
  filename: string
  displayName: string
  type: ContentType
  enabled: boolean
  sizeKb: number
  requiredBy?: string[]
  dependencyInfoIncomplete?: boolean
  iconDataUrl?: string
}
type WorldEntry = { name: string; lastModified: number; sizeKb: number }
type ScreenshotEntry = {
  filename: string
  sizeKb: number
  timestamp: number
  dataUrl: string | null
}
type ModUpdateEntry = {
  requiredProjectIds?: string[] | null
  filename: string
  projectId: string
  latestVersionId: string
  latestVersionName: string
  latestFilename: string
  downloadUrl: string
  hasUpdate: boolean
  updateLocked: boolean
  latestSha512: string
  latestSha1?: string
  contentType: string
}

type TabFilter = 'all' | ContentType | 'worlds' | 'screenshots' | 'updates' | 'servers'
type ServerEntry = { name: string; ip: string; icon?: string }
type ModProfile = { id: string; name: string; enabledFiles: string[] }
type PingResult = { online: number; max: number; latencyMs: number } | null | 'loading'

// Tab labels and empty messages are now loaded from i18n — see useInstanceDetailT() below

const TYPE_COLOR: Record<ContentType, string> = {
  mod: 'var(--accent)',
  resourcepack: '#6aab9c',
  shader: '#c9a227',
  datapack: '#9c6aab',
}

interface Props {
  instance: Instance | null
  open: boolean
  onOpenChange: (v: boolean) => void
  onUpdateApplied?: (instanceId: string) => void
  onInstanceUpdated?: () => void
  onLaunch?: (quickPlay?: QuickPlayTarget) => void
  isRunning?: boolean
  onShareWorld?: () => void
  onEdit?: () => void
}

function formatDate(ts: number, t: T['instanceDetail']): string {
  const d = new Date(ts)
  const now = Date.now()
  const diff = now - ts
  const days = Math.floor(diff / 86400_000)
  if (days === 0) return t.today
  if (days === 1) return t.yesterday
  if (days < 7) return t.daysAgo(days)
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatSize(kb: number): string {
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`
  return `${kb} KB`
}

export function InstanceModsDialog({
  instance,
  open,
  onOpenChange,
  onUpdateApplied,
  onInstanceUpdated,
  onLaunch,
  onShareWorld,
  isRunning,
  onEdit,
}: Props) {
  const t = useT()
  const td = t.instanceDetail

  const CONTENT_TABS: Array<{ id: TabFilter; label: string }> = [
    { id: 'all', label: td.tabAll },
    { id: 'mod', label: td.tabMods },
    { id: 'resourcepack', label: td.tabResourcepack },
    { id: 'shader', label: td.tabShader },
    { id: 'datapack', label: td.tabDatapack },
    { id: 'worlds', label: td.tabWorlds },
    { id: 'screenshots', label: td.tabScreenshots },
    { id: 'servers', label: td.tabServers },
    { id: 'updates', label: td.tabUpdates },
  ]

  const EMPTY_MSG: Record<TabFilter, string> = {
    all: td.emptyAll,
    mod: td.emptyMods,
    resourcepack: td.emptyResourcepack,
    shader: td.emptyShader,
    datapack: td.emptyDatapack,
    worlds: td.emptyWorlds,
    screenshots: td.emptyScreenshots,
    servers: td.emptyServers,
    updates: td.emptyUpdates,
  }

  const [items, setItems] = useState<ContentEntry[]>([])
  const [worlds, setWorlds] = useState<WorldEntry[]>([])
  const [screenshots, setScreenshots] = useState<ScreenshotEntry[]>([])
  const [modUpdates, setModUpdates] = useState<ModUpdateEntry[]>([])
  const [servers, setServers] = useState<ServerEntry[]>([])
  const [iconHover, setIconHover] = useState(false)
  const [addingMod, setAddingMod] = useState(false)
  const iconInputRef = useRef<HTMLInputElement>(null)
  const modInputRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<TabFilter>('all')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [importingWorld, setImportingWorld] = useState(false)
  const [exportMsg, setExportMsg] = useState<string | null>(null)
  const [exportError, setExportError] = useState(false)
  const [exportPct, setExportPct] = useState<number | null>(null)
  const [updatingAll, setUpdatingAll] = useState(false)
  const [profiles, setProfiles] = useState<ModProfile[]>([])
  const [profilesError, setProfilesError] = useState<string | null>(null)
  const [profileBusy, setProfileBusy] = useState(false)
  const profileActionRef = useRef(false)
  const profileSessionRef = useRef(0)
  const profileReadRef = useRef(0)
  const [savingProfile, setSavingProfile] = useState(false)
  const [newProfileName, setNewProfileName] = useState('')
  const [selectedMods, setSelectedMods] = useState<Set<string>>(new Set())
  const [lightbox, setLightbox] = useState<ScreenshotEntry | null>(null)
  const [modSearch, setModSearch] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null)
  const [verifyIssues, setVerifyIssues] = useState(0)

  const [disableReview, setDisableReview] = useState<ContentEntry[]>([])

  const load = useCallback(async () => {
    if (!instance) return
    setLoading(true)
    setError(null)
    try {
      const [list, saved] = await Promise.all([
        api.mods.list(instance.id),
        api.instance.getById(instance.id),
      ])
      const records = new Map(
        (saved?.mods ?? [])
          .filter((m) => !m.contentType || m.contentType === 'mod')
          .map((m) => [m.fileName, m])
      )
      const parents = new Map<string, string[]>()
      let incomplete = false
      for (const entry of list.filter((e) => e.type === 'mod' && e.enabled)) {
        const record = records.get(entry.filename)
        if (!record?.requiredProjectIds) {
          incomplete = true
          continue
        }
        for (const id of record.requiredProjectIds) {
          const names = parents.get(id) ?? []
          names.push(record.name)
          parents.set(id, names)
        }
      }
      setItems(
        list.map((entry) => {
          if (entry.type !== 'mod') return entry
          const record = records.get(entry.filename.replace(/\.disabled$/, ''))
          return {
            ...entry,
            requiredBy: parents.get(record?.projectId ?? '') ?? [],
            dependencyInfoIncomplete: incomplete || !record,
          }
        })
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [instance])

  const loadWorlds = useCallback(async () => {
    if (!instance) return
    setLoading(true)
    setError(null)
    try {
      setWorlds(await api.mc.worlds(instance.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [instance])

  const loadScreenshots = useCallback(async () => {
    if (!instance) return
    setLoading(true)
    setError(null)
    try {
      setScreenshots(await api.mc.screenshots(instance.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [instance])

  const loadUpdates = useCallback(
    async (force = false) => {
      if (!instance) return
      setLoading(true)
      setError(null)
      try {
        setModUpdates(await api.modrinth.checkModUpdates(instance.id, force))
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    },
    [instance]
  )

  const loadServers = useCallback(async () => {
    if (!instance) return
    setLoading(true)
    setError(null)
    try {
      setServers((await api.mc.servers(instance.id)) as ServerEntry[])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [instance])

  const loadProfiles = useCallback(async () => {
    if (!instance) return
    const session = profileSessionRef.current
    const request = ++profileReadRef.current
    try {
      const list = (await api.mods.profilesList(instance.id)) as ModProfile[]
      if (session !== profileSessionRef.current || request !== profileReadRef.current) return
      setProfiles(list)
      setProfilesError(null)
    } catch (e) {
      if (session !== profileSessionRef.current || request !== profileReadRef.current) return
      setProfilesError(e instanceof Error ? e.message : String(e))
    }
  }, [instance])

  // Audit recorded installs against the files on disk (hash + existence); with
  // repair=true, missing/corrupt files are re-downloaded from the recorded URL.
  const handleVerify = useCallback(
    async (repair: boolean) => {
      if (!instance || verifying) return
      setVerifying(true)
      try {
        const results = await api.mods.verify(instance.id, repair)
        const bad = results.filter((r) => r.status === 'missing' || r.status === 'corrupt')
        setVerifyIssues(bad.length)
        if (repair) {
          const repaired = results.filter((r) => r.repaired).length
          setVerifyMsg(td.verifyRepaired(repaired, repaired + bad.length))
          await load()
        } else {
          setVerifyMsg(
            bad.length === 0 ? td.verifyAllOk(results.length) : td.verifyIssues(bad.length)
          )
        }
      } catch (e) {
        setVerifyMsg(e instanceof Error ? e.message : String(e))
        setVerifyIssues(0)
      } finally {
        setVerifying(false)
      }
    },
    [instance, verifying, load, td]
  )

  // Track which tabs have already been loaded this session — avoids re-fetching on tab revisit
  const [loadedTabs, setLoadedTabs] = useState<Set<string>>(new Set())

  useEffect(
    () => () => {
      profileSessionRef.current += 1
      profileReadRef.current += 1
    },
    [open, instance?.id]
  )

  useEffect(() => {
    if (!open) return
    setItems([])
    setWorlds([])
    setScreenshots([])
    setModUpdates([])
    setServers([])
    setProfiles([])
    setProfilesError(null)
    setDisableReview([])
    setTab('all')
    setError(null)
    setSelectedMods(new Set())
    setLoadedTabs(new Set())
    load()
  }, [open, load])

  useEffect(() => {
    setSelectedMods(new Set())
    setModSearch?.('')
  }, [tab])

  useEffect(() => {
    if (!open) return
    const loaded = (key: string) => loadedTabs.has(key)
    const mark = (key: string) => setLoadedTabs((prev) => new Set([...prev, key]))
    if (tab === 'worlds' && !loaded('worlds')) {
      loadWorlds()
      mark('worlds')
    } else if (tab === 'screenshots' && !loaded('screenshots')) {
      loadScreenshots()
      mark('screenshots')
    } else if (tab === 'updates' && !loaded('updates')) {
      loadUpdates()
      mark('updates')
    } else if (tab === 'servers' && !loaded('servers')) {
      loadServers()
      mark('servers')
    } else if ((tab === 'mod' || tab === 'all') && !loaded('profiles')) {
      loadProfiles()
      mark('profiles')
    }
  }, [tab, open, loadedTabs, loadWorlds, loadScreenshots, loadUpdates, loadServers, loadProfiles])

  if (!open || !instance) return null

  const isContentTab =
    tab !== 'worlds' && tab !== 'screenshots' && tab !== 'updates' && tab !== 'servers'
  const baseVisible = isContentTab
    ? tab === 'all'
      ? items
      : items.filter((it) => it.type === tab)
    : []
  const visible = modSearch
    ? baseVisible.filter((e) => e.displayName.toLowerCase().includes(modSearch.toLowerCase()))
    : baseVisible
  const updatesAvailable = modUpdates.filter((u) => u.hasUpdate && !u.updateLocked)
  const lockedUpdates = modUpdates.filter((u) => u.hasUpdate && u.updateLocked)

  const counts: Partial<Record<TabFilter, number>> = {
    all: items.length,
    mod: items.filter((i) => i.type === 'mod').length,
    resourcepack: items.filter((i) => i.type === 'resourcepack').length,
    shader: items.filter((i) => i.type === 'shader').length,
    datapack: items.filter((i) => i.type === 'datapack').length,
    worlds: worlds.length,
    screenshots: screenshots.length,
    servers: servers.length,
    updates: updatesAvailable.length,
  }

  async function handleToggle(entry: ContentEntry, reviewed = false) {
    if (!reviewed && entry.enabled && entry.type === 'mod') {
      setDisableReview([entry])
      return
    }
    if (!instance) return
    setBusy((prev) => new Set([...prev, entry.filename]))
    try {
      await api.mods.toggle(instance.id, entry.filename, entry.type)
      await load()
    } catch {
      /* ignore */
    } finally {
      setBusy((prev) => {
        const n = new Set(prev)
        n.delete(entry.filename)
        return n
      })
    }
  }

  async function handleDelete(entry: ContentEntry) {
    if (!instance) return
    setBusy((prev) => new Set([...prev, entry.filename]))
    try {
      await api.mods.delete(instance.id, entry.filename, entry.type)
      setItems((prev) => prev.filter((m) => m.filename !== entry.filename))
    } catch {
      /* ignore */
    } finally {
      setBusy((prev) => {
        const n = new Set(prev)
        n.delete(entry.filename)
        return n
      })
    }
  }

  async function handleDeleteWorld(worldName: string) {
    if (!instance) return
    setBusy((prev) => new Set([...prev, worldName]))
    try {
      await api.mc.deleteWorld(instance.id, worldName)
      setWorlds((prev) => prev.filter((w) => w.name !== worldName))
    } catch {
      /* ignore */
    } finally {
      setBusy((prev) => {
        const n = new Set(prev)
        n.delete(worldName)
        return n
      })
    }
  }

  async function handleIconPick(e: ChangeEvent<HTMLInputElement>) {
    if (!instance) return
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const dataUrl = await compressImage(file, 400)
      await api.instance.update(instance.id, { iconPath: dataUrl })
      onInstanceUpdated?.()
    } catch {
      /* ignore */
    }
    e.target.value = ''
  }

  async function handleAddModFile(e: ChangeEvent<HTMLInputElement>) {
    if (!instance) return
    const file = e.target.files?.[0]
    const path = file && getFilePath(file)
    if (!path) return
    setAddingMod(true)
    try {
      await api.mods.installLocal(instance.id, path)
      await load()
    } catch {
      /* ignore */
    } finally {
      setAddingMod(false)
    }
    e.target.value = ''
  }

  // Tauri has no real path from <input type=file>; use the native picker instead.
  async function handleAddModBrowse() {
    if (!instance) return
    const paths = await pickModFiles()
    if (!paths.length) return
    setAddingMod(true)
    try {
      for (const p of paths) await api.mods.installLocal(instance.id, p)
      await load()
    } catch {
      /* ignore */
    } finally {
      setAddingMod(false)
    }
  }

  async function handleApplyProfile(profileId: string) {
    if (!instance || profileActionRef.current) return
    profileActionRef.current = true
    const session = profileSessionRef.current
    setProfileBusy(true)
    setProfilesError(null)
    try {
      await api.mods.profilesApply(instance.id, profileId)
      if (session === profileSessionRef.current) await load()
    } catch (e) {
      if (session === profileSessionRef.current)
        setProfilesError(e instanceof Error ? e.message : String(e))
    } finally {
      profileActionRef.current = false
      setProfileBusy(false)
    }
  }

  async function handleSaveProfile() {
    if (!instance || !newProfileName.trim() || profileActionRef.current) return
    profileActionRef.current = true
    const session = profileSessionRef.current
    setProfileBusy(true)
    setProfilesError(null)
    try {
      const enabledFiles = items
        .filter((i) => i.type === 'mod' && i.enabled)
        .map((i) => i.filename.replace(/\.disabled$/, ''))
      const p = (await api.mods.profilesSave(
        instance.id,
        newProfileName.trim(),
        enabledFiles
      )) as ModProfile
      if (session !== profileSessionRef.current) return
      profileReadRef.current += 1
      setProfiles((prev) => [...prev, p])
      setNewProfileName('')
      setSavingProfile(false)
    } catch (e) {
      if (session === profileSessionRef.current)
        setProfilesError(e instanceof Error ? e.message : String(e))
    } finally {
      profileActionRef.current = false
      setProfileBusy(false)
    }
  }

  async function handleDeleteProfile(profileId: string) {
    if (!instance || profileActionRef.current) return
    profileActionRef.current = true
    const session = profileSessionRef.current
    setProfileBusy(true)
    setProfilesError(null)
    try {
      await api.mods.profilesDelete(instance.id, profileId)
      if (session !== profileSessionRef.current) return
      profileReadRef.current += 1
      setProfiles((prev) => prev.filter((p) => p.id !== profileId))
    } catch (e) {
      if (session === profileSessionRef.current)
        setProfilesError(e instanceof Error ? e.message : String(e))
    } finally {
      profileActionRef.current = false
      setProfileBusy(false)
    }
  }

  async function handleBulkToggle(enable: boolean) {
    if (!instance || selectedMods.size === 0) return
    const targets = visible.filter(
      (e) => selectedMods.has(e.filename) && e.enabled !== enable && !e.filename.includes('/')
    )
    if (!enable && targets.some((e) => e.type === 'mod')) {
      setDisableReview(targets)
      return
    }
    setBusy((prev) => new Set([...prev, ...targets.map((e) => e.filename)]))
    try {
      for (const entry of targets) await api.mods.toggle(instance.id, entry.filename, entry.type)
      await load()
      setSelectedMods(new Set())
    } catch {
      /* ignore */
    } finally {
      setBusy((prev) => {
        const n = new Set(prev)
        targets.forEach((e) => n.delete(e.filename))
        return n
      })
    }
  }

  async function handleBulkDelete() {
    if (!instance || selectedMods.size === 0) return
    const targets = visible.filter((e) => selectedMods.has(e.filename))
    setBusy((prev) => new Set([...prev, ...targets.map((e) => e.filename)]))
    try {
      for (const entry of targets) await api.mods.delete(instance.id, entry.filename, entry.type)
      setItems((prev) => prev.filter((m) => !selectedMods.has(m.filename)))
      setSelectedMods(new Set())
    } catch {
      /* ignore */
    } finally {
      setBusy((prev) => {
        const n = new Set(prev)
        targets.forEach((e) => n.delete(e.filename))
        return n
      })
    }
  }

  async function handleImportWorld() {
    if (!instance || importingWorld) return
    setImportingWorld(true)
    try {
      const name = await api.mc.importWorld(instance.id)
      if (name) await loadWorlds()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setImportingWorld(false)
    }
  }

  async function handleExport(format: 'zip' | 'mrpack' = 'zip') {
    if (!instance || exporting) return
    setExporting(true)
    setExportMsg(null)
    setExportError(false)
    setExportPct(0)
    const off = onExportProgress((p) => {
      if (p.id === instance.id) setExportPct(Math.round(p.percent))
    })
    try {
      const path =
        format === 'mrpack'
          ? await api.instance.exportMrpack(instance.id, instance.name)
          : await api.instance.export(instance.id)
      if (path) setExportMsg(td.exportedTo(path))
    } catch (e) {
      setExportError(true)
      setExportMsg(td.exportFailed(e instanceof Error ? e.message : String(e)))
    } finally {
      off()
      setExporting(false)
      setExportPct(null)
      setTimeout(() => setExportMsg(null), 5000)
    }
  }

  const dialog = (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        background: 'rgba(0,0,0,.72)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false)
      }}
    >
      <div className="detail-dialog" onClick={(e) => e.stopPropagation()}>
        {/* Hidden file inputs */}
        <input
          ref={iconInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleIconPick}
        />
        <input
          ref={modInputRef}
          type="file"
          accept=".jar,.zip"
          style={{ display: 'none' }}
          onChange={handleAddModFile}
        />

        {/* Header */}
        <div className="detail-header">
          {/* Instance icon — click to change */}
          <div
            title={td.changeImage}
            onClick={() => iconInputRef.current?.click()}
            onMouseEnter={() => setIconHover(true)}
            onMouseLeave={() => setIconHover(false)}
            className="detail-icon"
            style={{
              cursor: 'pointer',
              position: 'relative',
              borderColor: iconHover ? 'var(--accent)' : undefined,
              transition: 'border-color 120ms',
            }}
          >
            {instance.iconPath ? (
              <img
                src={instance.iconPath}
                alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 24,
                  color: 'var(--accent)',
                }}
              >
                ⬡
              </div>
            )}
            {iconHover && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'rgba(0,0,0,.55)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span style={{ fontSize: 18, color: '#fff' }}>🖼</span>
              </div>
            )}
          </div>

          {/* Instance info */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              className="detail-title"
              style={{
                fontSize: 24,
                fontWeight: 850,
                color: 'var(--ink)',
                lineHeight: 1.05,
                letterSpacing: '-.03em',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {instance.name}
            </div>
            <div
              className="detail-meta"
              style={{
                fontSize: 11,
                color: 'var(--ink-4)',
                marginTop: 8,
                display: 'flex',
                gap: 8,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  border: '1px solid var(--border-r)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '3px 8px',
                  background: 'color-mix(in srgb, var(--bg) 76%, transparent)',
                }}
              >
                MC {instance.minecraftVersion}
              </span>
              <span style={{ color: 'var(--border-r)' }}>·</span>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  color: 'var(--accent-hi)',
                  border: '1px solid color-mix(in srgb, var(--accent) 35%, transparent)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '3px 8px',
                  background: 'var(--accent-tint)',
                }}
              >
                {instance.modLoader?.toUpperCase() ?? t.home.vanilla.toUpperCase()}
              </span>
              <span style={{ color: 'var(--border-r)' }}>·</span>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  border: '1px solid var(--border-r)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '3px 8px',
                  background: 'color-mix(in srgb, var(--bg) 76%, transparent)',
                }}
              >
                {t.home.modCount(items.length)}
              </span>
            </div>
            {instance.playtimeLog && Object.keys(instance.playtimeLog).length > 0 && (
              <PlaytimeChart log={instance.playtimeLog} />
            )}
          </div>

          {/* Actions */}
          <div
            className="detail-actions"
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              flexShrink: 0,
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
            }}
          >
            {onShareWorld && (
              <Button
                variant="secondary"
                disabled={isRunning || !instance.isInstalled}
                onClick={() => {
                  onShareWorld()
                  onOpenChange(false)
                }}
                title={isRunning ? t.social.restartToShare : t.social.shareWorldHint}
              >
                {t.social.shareWorld}
              </Button>
            )}
            {onLaunch && (
              <Button
                variant={isRunning ? 'danger' : 'primary'}
                onClick={() => {
                  onLaunch()
                  onOpenChange(false)
                }}
                style={{
                  height: 36,
                  padding: '0 18px',
                  fontSize: 13,
                  letterSpacing: '.04em',
                  fontWeight: 700,
                }}
              >
                {isRunning ? td.stopBtn : td.playBtn}
              </Button>
            )}
            {onEdit && (
              <Button
                variant="secondary"
                onClick={() => {
                  onEdit()
                  onOpenChange(false)
                }}
                style={{ height: 36, padding: '0 12px', fontSize: 12 }}
              >
                {td.edit}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleExport('zip')}
              disabled={exporting}
              title={td.exportZipTip}
              style={{ fontSize: 11 }}
            >
              {exporting ? td.exporting : td.exportZip}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleExport('mrpack')}
              disabled={exporting}
              title={td.exportMrpackTip}
              style={{ fontSize: 11 }}
            >
              {exporting ? td.exporting : td.exportMrpack}
            </Button>
            {tab === 'updates' && updatesAvailable.length > 0 && (
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  if (!instance || updatingAll) return
                  setUpdatingAll(true)
                  setError(null)
                  try {
                    const results = await api.modrinth.applyModUpdates(
                      instance.id,
                      updatesAvailable.map((u) => ({
                        filename: u.filename,
                        projectId: u.projectId,
                        downloadUrl: u.downloadUrl,
                        newFilename: u.latestFilename,
                        requiredProjectIds: u.requiredProjectIds,
                        latestVersionId: u.latestVersionId,
                        latestVersionName: u.latestVersionName,
                        sha512: u.latestSha512,
                        sha1: u.latestSha1,
                        contentType: u.contentType,
                      }))
                    )
                    const failed = results.filter((result) => !result.success)
                    await loadUpdates(true)
                    await load()
                    if (results.some((result) => result.success)) {
                      onUpdateApplied?.(instance.id)
                    }
                    if (failed.length > 0) {
                      throw new Error(
                        td.updateFailed(failed.length, failed[0].error ?? 'Unknown error')
                      )
                    }
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e))
                  } finally {
                    setUpdatingAll(false)
                  }
                }}
                disabled={updatingAll}
                style={{ fontSize: 11 }}
              >
                {updatingAll ? td.updating : td.updateAll(updatesAvailable.length)}
              </Button>
            )}
            {isContentTab && (tab === 'mod' || tab === 'all') && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleVerify(false)}
                disabled={verifying}
                title={td.verifyFilesTip}
                style={{ fontSize: 11 }}
              >
                {verifying ? td.verifying : td.verifyFiles}
              </Button>
            )}
            {isContentTab && (
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  supportsFilePicker ? handleAddModBrowse() : modInputRef.current?.click()
                }
                disabled={addingMod}
                style={{ fontSize: 11 }}
              >
                {addingMod ? td.adding : td.addFile}
              </Button>
            )}
            {tab === 'worlds' && (
              <Button
                variant="primary"
                size="sm"
                onClick={handleImportWorld}
                disabled={importingWorld}
                title={td.importWorldTip}
                style={{ fontSize: 11 }}
              >
                {importingWorld ? td.importingWorld : td.importWorld}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={
                tab === 'worlds'
                  ? loadWorlds
                  : tab === 'screenshots'
                    ? loadScreenshots
                    : tab === 'updates'
                      ? () => loadUpdates(true)
                      : tab === 'servers'
                        ? loadServers
                        : load
              }
              style={{ fontSize: 11 }}
            >
              {td.refresh}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              style={{ color: 'var(--ink-4)', fontSize: 18, lineHeight: 1 }}
            >
              ✕
            </Button>
          </div>
        </div>

        {/* Tabs */}
        <div className="detail-tabs">
          {CONTENT_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="detail-tab"
              data-active={tab === t.id}
            >
              {t.label}
              {(counts[t.id] ?? 0) > 0 && (
                <span
                  style={{
                    fontSize: 10,
                    lineHeight: 1,
                    background: tab === t.id ? 'var(--accent)' : 'var(--surface-3)',
                    color: tab === t.id ? '#fff' : 'var(--ink-4)',
                    borderRadius: 'var(--radius-md)',
                    padding: '1px 5px',
                  }}
                >
                  {counts[t.id]}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Verify result strip */}
        {verifyMsg && (tab === 'mod' || tab === 'all') && (
          <div
            className="detail-strip"
            style={{ minHeight: 34, display: 'flex', alignItems: 'center', gap: 10 }}
          >
            <div
              style={{
                width: 8,
                height: 8,
                flexShrink: 0,
                background: verifyIssues > 0 ? 'var(--lava)' : 'var(--grass)',
              }}
            />
            <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>{verifyMsg}</span>
            {verifyIssues > 0 && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleVerify(true)}
                disabled={verifying}
                style={{ fontSize: 11, marginLeft: 'auto' }}
              >
                {verifying ? td.verifying : td.repairFiles}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setVerifyMsg(null)
                setVerifyIssues(0)
              }}
              style={{
                color: 'var(--ink-4)',
                fontSize: 13,
                marginLeft: verifyIssues > 0 ? 0 : 'auto',
              }}
            >
              ✕
            </Button>
          </div>
        )}

        {/* Mod profiles strip */}
        {isContentTab && (tab === 'mod' || tab === 'all') && (
          <div className="detail-strip" style={{ minHeight: 38 }}>
            <span
              style={{
                fontSize: 10,
                color: 'var(--ink-4)',
                fontWeight: 700,
                letterSpacing: '.06em',
                textTransform: 'uppercase',
                flexShrink: 0,
                marginRight: 2,
              }}
            >
              {td.profiles}
            </span>
            {profiles.map((p) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center' }}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleApplyProfile(p.id)}
                  disabled={profileBusy || !!profilesError || isRunning}
                  title={td.applyProfileTip(p.name, p.enabledFiles.length)}
                  className="glow-hover"
                  style={{
                    fontSize: 11,
                    padding: '2px 8px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border-r)',
                    borderRadius: 'var(--radius-sm) 0 0 var(--radius-sm)',
                    color: 'var(--ink-2)',
                    borderRight: 'none',
                  }}
                  onMouseEnter={(e) => {
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--accent)'
                    ;(e.currentTarget as HTMLElement).style.color = 'var(--accent)'
                  }}
                  onMouseLeave={(e) => {
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-r)'
                    ;(e.currentTarget as HTMLElement).style.color = 'var(--ink-2)'
                  }}
                >
                  {p.name}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => handleDeleteProfile(p.id)}
                  disabled={profileBusy || !!profilesError}
                  title={td.deleteProfileTip}
                  style={{
                    fontSize: 10,
                    padding: '2px 5px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border-r)',
                    borderRadius: '0 var(--radius-sm) var(--radius-sm) 0',
                    color: 'var(--ink-4)',
                    lineHeight: 1,
                  }}
                  onMouseEnter={(e) => {
                    ;(e.currentTarget as HTMLElement).style.color = 'var(--lava)'
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--lava)'
                  }}
                  onMouseLeave={(e) => {
                    ;(e.currentTarget as HTMLElement).style.color = 'var(--ink-4)'
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-r)'
                  }}
                >
                  ✕
                </Button>
              </div>
            ))}
            {savingProfile ? (
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input
                  autoFocus
                  value={newProfileName}
                  disabled={profileBusy}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveProfile()
                    if (e.key === 'Escape') {
                      setSavingProfile(false)
                      setNewProfileName('')
                    }
                  }}
                  placeholder={td.profileNamePlaceholder}
                  style={{
                    height: 22,
                    padding: '0 7px',
                    fontSize: 11,
                    width: 120,
                    background: 'var(--bg)',
                    border: '1px solid var(--accent)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink)',
                    outline: 'none',
                  }}
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleSaveProfile}
                  disabled={profileBusy || !!profilesError || !newProfileName.trim()}
                  style={{ fontSize: 11, padding: '1px 8px' }}
                >
                  {td.saving}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSavingProfile(false)
                    setNewProfileName('')
                  }}
                  style={{ fontSize: 11, padding: '1px 8px' }}
                >
                  {td.cancel}
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSavingProfile(true)}
                disabled={profileBusy || !!profilesError}
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  background: 'none',
                  border: '1px dashed var(--border-r)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-4)',
                }}
                onMouseEnter={(e) => {
                  ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--accent)'
                  ;(e.currentTarget as HTMLElement).style.color = 'var(--accent)'
                }}
                onMouseLeave={(e) => {
                  ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-r)'
                  ;(e.currentTarget as HTMLElement).style.color = 'var(--ink-4)'
                }}
              >
                {td.saveProfile}
              </Button>
            )}
          </div>
        )}

        {isContentTab && (tab === 'mod' || tab === 'all') && profilesError && (
          <div className="detail-strip" role="alert" style={{ color: 'var(--lava)', fontSize: 12 }}>
            <span style={{ flex: 1 }}>{profilesError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadProfiles()}
              disabled={profileBusy}
            >
              {td.retryProfiles}
            </Button>
          </div>
        )}

        {instance && (tab === 'mod' || tab === 'all') && (
          <ModScannerPanel key={instance.id} instanceId={instance.id} />
        )}

        {disableReview.length > 0 && (
          <div className="detail-strip" role="group" aria-label={td.reviewDisable}>
            <div>
              <strong>{td.reviewDisable}</strong>
              {disableReview.map((e) => (
                <div key={e.type + e.filename}>
                  {e.displayName}
                  {e.type === 'mod' && <> &middot; {dependencySummary(e, td)}</>}
                </div>
              ))}
            </div>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                const entries = disableReview
                setDisableReview([])
                for (const entry of entries) await handleToggle(entry, true)
                setSelectedMods(new Set())
              }}
            >
              {td.disable}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDisableReview([])}>
              {td.cancel}
            </Button>
          </div>
        )}

        {/* Bulk action bar */}
        {isContentTab && selectedMods.size > 0 && (
          <div
            className="detail-strip"
            style={{ background: 'var(--accent-tint)', borderBottom: '1px solid var(--accent)' }}
          >
            <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700, minWidth: 70 }}>
              {td.selected(selectedMods.size)}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleBulkToggle(true)}
              style={{
                fontSize: 11,
                padding: '2px 10px',
                background: 'var(--surface-2)',
                color: 'var(--grass)',
                border: '1px solid var(--grass)',
                fontWeight: 600,
              }}
            >
              {td.enable}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => handleBulkToggle(false)}
              style={{
                fontSize: 11,
                padding: '2px 10px',
                background: 'var(--surface-2)',
                color: 'var(--gold)',
                border: '1px solid var(--gold)',
                fontWeight: 600,
              }}
            >
              {td.disable}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={handleBulkDelete}
              style={{
                fontSize: 11,
                padding: '2px 10px',
                background: 'var(--surface-2)',
                color: 'var(--lava)',
                border: '1px solid var(--lava)',
                fontWeight: 600,
              }}
            >
              {td.delete}
            </Button>
            <div style={{ flex: 1 }} />
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setSelectedMods(
                  new Set(visible.filter((e) => !e.filename.includes('/')).map((e) => e.filename))
                )
              }
              style={{ fontSize: 10, color: 'var(--ink-3)' }}
            >
              {td.selectAll}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedMods(new Set())}
              style={{ fontSize: 10, color: 'var(--ink-4)' }}
            >
              {td.clear}
            </Button>
          </div>
        )}

        {/* Export progress */}
        {exportPct !== null && (
          <div
            style={{
              padding: '8px 16px',
              background: 'var(--bg)',
              borderBottom: '1px solid var(--line)',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div
              style={{
                flex: 1,
                height: 6,
                borderRadius: 'calc(var(--radius) * 0.375)',
                background: 'var(--surface-2)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${exportPct}%`,
                  height: '100%',
                  background: 'var(--accent)',
                  transition: 'width .15s linear',
                }}
              />
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--ink-3)',
                minWidth: 64,
                textAlign: 'right',
              }}
            >
              {td.exporting} {exportPct}%
            </span>
          </div>
        )}

        {/* Export message */}
        {exportMsg && (
          <div
            style={{
              padding: '6px 16px',
              fontSize: 11,
              color: exportError ? 'var(--lava)' : 'var(--grass)',
              background: 'var(--bg)',
              borderBottom: '1px solid var(--line)',
              flexShrink: 0,
            }}
          >
            {exportMsg}
          </div>
        )}

        {/* Body */}
        {/* Mod search */}
        {isContentTab && items.length > 6 && (
          <div className="detail-strip" style={{ padding: '8px 12px' }}>
            <input
              className="detail-search"
              value={modSearch}
              onChange={(e) => setModSearch(e.target.value)}
              placeholder={td.searchModsPlaceholder}
            />
          </div>
        )}

        <div
          className="detail-body"
          style={{ flex: 1, overflowY: 'auto', padding: tab === 'screenshots' ? 14 : '8px 0' }}
        >
          {loading ? (
            <RowsSkeleton rows={7} />
          ) : error ? (
            <div style={{ padding: '20px 16px', color: 'var(--lava)', fontSize: 12 }}>{error}</div>
          ) : tab === 'worlds' ? (
            worlds.length === 0 ? (
              <EmptyMsg msg={EMPTY_MSG.worlds} sub={td.emptyWorldsSub} />
            ) : (
              worlds.map((w) => (
                <WorldRow
                  key={w.name}
                  world={w}
                  isBusy={busy.has(w.name)}
                  onDelete={() => handleDeleteWorld(w.name)}
                  onBackup={async () => {
                    if (!instance) return
                    try {
                      await api.mc.backupWorld(instance.id, w.name)
                    } catch {
                      /* ignore */
                    }
                  }}
                  onPlay={
                    onLaunch && !isRunning
                      ? () => {
                          onLaunch({ kind: 'world', name: w.name })
                          onOpenChange(false)
                        }
                      : undefined
                  }
                  onShortcut={() =>
                    api.mc.createShortcut(instance.id, `${instance.name} — ${w.name}`, {
                      kind: 'world',
                      name: w.name,
                    })
                  }
                />
              ))
            )
          ) : tab === 'screenshots' ? (
            screenshots.length === 0 ? (
              <EmptyMsg msg={EMPTY_MSG.screenshots} sub={td.emptyScreensSub} />
            ) : (
              <div
                className="detail-screenshot-grid"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}
              >
                {screenshots.map((s) => (
                  <ScreenshotThumb key={s.filename} shot={s} onClick={() => setLightbox(s)} />
                ))}
              </div>
            )
          ) : tab === 'servers' ? (
            servers.length === 0 ? (
              <EmptyMsg msg={EMPTY_MSG.servers} sub={td.emptyServersSub} />
            ) : (
              servers.map((s) => (
                <ServerRow
                  key={s.ip}
                  server={s}
                  onJoin={
                    onLaunch && !isRunning
                      ? () => {
                          onLaunch({ kind: 'server', address: s.ip })
                          onOpenChange(false)
                        }
                      : undefined
                  }
                  onShortcut={() =>
                    api.mc.createShortcut(instance.id, `${instance.name} — ${s.name || s.ip}`, {
                      kind: 'server',
                      address: s.ip,
                    })
                  }
                />
              ))
            )
          ) : tab === 'updates' ? (
            modUpdates.length === 0 ? (
              <EmptyMsg msg={EMPTY_MSG.updates} sub={td.emptyUpdatesSub} />
            ) : (
              <>
                {lockedUpdates.length > 0 && (
                  <p role="status">
                    {td.skippedLocked} {lockedUpdates.map((u) => u.filename).join(', ')}
                  </p>
                )}
                {modUpdates.map((u) => (
                  <UpdateRow
                    key={u.contentType + u.filename}
                    entry={u}
                    disabled={updatingAll}
                    onToggleLock={async () => {
                      setUpdatingAll(true)
                      try {
                        await api.modrinth.setUpdateLock(instance.id, u.projectId, !u.updateLocked)
                        setModUpdates((rows) =>
                          rows.map((row) =>
                            row.projectId === u.projectId
                              ? { ...row, updateLocked: !u.updateLocked }
                              : row
                          )
                        )
                        onUpdateApplied?.(instance.id)
                      } catch (e) {
                        setError(String(e))
                      } finally {
                        setUpdatingAll(false)
                      }
                    }}
                  />
                ))}
              </>
            )
          ) : visible.length === 0 ? (
            <EmptyMsg msg={EMPTY_MSG[tab]} sub={td.emptyContentSub} />
          ) : (
            visible.map((entry) => (
              <ContentRow
                key={entry.filename}
                entry={entry}
                isBusy={busy.has(entry.filename)}
                selected={selectedMods.has(entry.filename)}
                onSelect={() =>
                  setSelectedMods((prev) => {
                    const next = new Set(prev)
                    if (next.has(entry.filename)) next.delete(entry.filename)
                    else next.add(entry.filename)
                    return next
                  })
                }
                onToggle={() => handleToggle(entry)}
                onDelete={() => handleDelete(entry)}
              />
            ))
          )}
        </div>

        {/* Screenshot lightbox rendered via portal to escape overflow:hidden and stacking context */}
        {lightbox &&
          createPortal(
            <ScreenshotLightbox
              shot={lightbox}
              instanceId={instance.id}
              onClose={() => setLightbox(null)}
              onOpenExternal={() => {
                api.mc.openScreenshot(instance.id, lightbox.filename).catch(() => {})
                setLightbox(null)
              }}
              onRename={async (newName) => {
                const oldName = lightbox.filename
                const renamed = await api.mc.renameScreenshot(instance.id, oldName, newName)
                setScreenshots((current) =>
                  current.map((shot) =>
                    shot.filename === oldName ? { ...shot, filename: renamed } : shot
                  )
                )
                setLightbox((current) =>
                  current?.filename === oldName ? { ...current, filename: renamed } : current
                )
              }}
              onDelete={async () => {
                await api.mc.deleteScreenshot(instance.id, lightbox.filename)
                setScreenshots((current) =>
                  current.filter((shot) => shot.filename !== lightbox.filename)
                )
                setLightbox(null)
              }}
            />,
            document.body
          )}
      </div>
    </div>
  )

  return createPortal(dialog, document.body)
}

function ScreenshotLightbox({
  shot,
  instanceId,
  onClose,
  onOpenExternal,
  onRename,
  onDelete,
}: {
  shot: ScreenshotEntry
  instanceId: string
  onClose: () => void
  onOpenExternal: () => void
  onRename: (newName: string) => Promise<void>
  onDelete: () => Promise<void>
}) {
  const t = useT()
  const [fullSrc, setFullSrc] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState(() => shot.filename.replace(/\.[^.]+$/, ''))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, busy])

  useEffect(() => {
    setFullSrc(null)
    api.mc
      .screenshotFull(instanceId, shot.filename)
      .then((s) => setFullSrc(s))
      .catch(() => {})
  }, [shot.filename, instanceId])

  useEffect(() => {
    setRenameDraft(shot.filename.replace(/\.[^.]+$/, ''))
    setRenaming(false)
    setConfirmDelete(false)
    setActionError(null)
  }, [shot.filename])

  async function submitRename() {
    if (!renameDraft.trim() || busy) return
    setBusy(true)
    setActionError(null)
    try {
      await onRename(renameDraft)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function deleteScreenshot() {
    if (busy) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setBusy(true)
    setActionError(null)
    try {
      await onDelete()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
      setBusy(false)
    }
  }

  return (
    <div
      onClick={(e) => {
        e.stopPropagation()
        if (!busy) onClose()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10001,
        background: 'rgba(0,0,0,.93)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
      }}
    >
      <img
        src={fullSrc ?? shot.dataUrl ?? undefined}
        alt={shot.filename}
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '90vw',
          maxHeight: '82vh',
          objectFit: 'contain',
          borderRadius: 'var(--radius-sm)',
          boxShadow: 'var(--shadow-floating)',
          opacity: fullSrc ? 1 : 0.65,
          transition: 'opacity 200ms',
        }}
      />
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}
      >
        <span
          style={{
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 11,
            color: 'rgba(255,255,255,.4)',
          }}
        >
          {shot.filename} · {shot.sizeKb} KB
        </span>
        <div
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'center',
          }}
        >
          {renaming ? (
            <>
              <input
                className="ni-input"
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void submitRename()
                  }
                }}
                placeholder={t.instanceDetail.screenshotNamePlaceholder}
                autoFocus
                disabled={busy}
                style={{
                  width: 240,
                  height: 32,
                  color: '#fff',
                  background: 'rgba(255,255,255,.08)',
                  borderColor: 'rgba(255,255,255,.18)',
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void submitRename()}
                disabled={!renameDraft.trim() || busy}
                style={{
                  fontSize: 11,
                  color: '#fff',
                  background: 'rgba(255,255,255,.12)',
                  border: '1px solid rgba(255,255,255,.24)',
                }}
              >
                {t.instanceDetail.saveScreenshotName}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRenaming(false)
                  setActionError(null)
                }}
                disabled={busy}
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,.7)',
                  background: 'rgba(255,255,255,.08)',
                  border: '1px solid rgba(255,255,255,.18)',
                }}
              >
                {t.instanceDetail.cancel}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRenaming(true)
                  setConfirmDelete(false)
                  setActionError(null)
                }}
                disabled={busy}
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,.7)',
                  background: 'rgba(255,255,255,.08)',
                  border: '1px solid rgba(255,255,255,.18)',
                }}
              >
                {t.instanceDetail.renameScreenshot}
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => void deleteScreenshot()}
                disabled={busy}
                style={{ fontSize: 11 }}
              >
                {confirmDelete ? t.instanceDetail.confirmScreenshotDelete : t.instanceDetail.delete}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onOpenExternal}
                disabled={busy}
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,.7)',
                  background: 'rgba(255,255,255,.08)',
                  border: '1px solid rgba(255,255,255,.18)',
                }}
              >
                {t.instanceDetail.openViewer}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onClose}
                disabled={busy}
                style={{
                  fontSize: 11,
                  color: 'rgba(255,255,255,.7)',
                  background: 'rgba(255,255,255,.08)',
                  border: '1px solid rgba(255,255,255,.18)',
                }}
              >
                ✕ {t.editInst.close}
              </Button>
            </>
          )}
        </div>
        {actionError && (
          <span
            role="alert"
            style={{ maxWidth: 560, fontSize: 11, color: '#ff8b8b', textAlign: 'center' }}
          >
            {actionError}
          </span>
        )}
      </div>
    </div>
  )
}

function pingColor(ms: number): string {
  if (ms < 80) return 'var(--grass)'
  if (ms < 150) return '#8bc34a'
  if (ms < 250) return 'var(--gold)'
  return 'var(--lava)'
}

/// Creates a desktop shortcut for a Quick Play target, with a transient result state.
function ShortcutButton({ onCreate }: { onCreate: () => Promise<unknown> }) {
  const t = useT()
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={state === 'busy'}
      title={t.instanceDetail.shortcutTip}
      onClick={async () => {
        if (state === 'busy') return
        setState('busy')
        try {
          await onCreate()
          setState('done')
        } catch {
          setState('error')
        }
        setTimeout(() => setState('idle'), 2500)
      }}
      style={{
        fontSize: 11,
        color:
          state === 'done' ? 'var(--grass)' : state === 'error' ? 'var(--lava)' : 'var(--ink-3)',
        background: 'none',
      }}
    >
      {state === 'done'
        ? t.instanceDetail.shortcutDone
        : state === 'error'
          ? t.instanceDetail.shortcutFailed
          : t.instanceDetail.shortcut}
    </Button>
  )
}

function ServerRow({
  server,
  onJoin,
  onShortcut,
}: {
  server: ServerEntry
  onJoin?: () => void
  onShortcut?: () => Promise<unknown>
}) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const [ping, setPing] = useState<PingResult>('loading')

  useEffect(() => {
    setPing('loading')
    api.mc
      .pingServer(server.ip)
      .then((r) => setPing(r))
      .catch(() => setPing(null))
  }, [server.ip])

  function copy() {
    navigator.clipboard.writeText(server.ip).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const isOnline = ping !== 'loading' && ping !== null
  const isOffline = ping === null

  return (
    <div
      className="detail-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 16px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          background: 'var(--surface-2)',
          border: '1px solid var(--border-r)',
          borderRadius: 'var(--radius-sm)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          fontSize: 18,
          overflow: 'hidden',
        }}
      >
        {server.icon ? (
          <img
            src={`data:image/png;base64,${server.icon}`}
            alt=""
            style={{ width: '100%', height: '100%', imageRendering: 'pixelated' }}
          />
        ) : (
          '🖥'
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--ink)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {server.name || t.instanceDetail.unknownServer}
        </div>
        <div
          style={{
            fontSize: 11,
            color: 'var(--ink-4)',
            marginTop: 2,
            display: 'flex',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
            {server.ip}
          </span>
          {ping === 'loading' && (
            <span style={{ color: 'var(--ink-4)', fontStyle: 'italic' }}>
              {t.instanceDetail.pinging}
            </span>
          )}
          {ping !== 'loading' && ping !== null && (
            <>
              <span
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  color: pingColor(ping.latencyMs),
                  fontWeight: 600,
                }}
              >
                {ping.latencyMs}ms
              </span>
              <span
                style={{
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  color: 'var(--ink-3)',
                }}
              >
                {t.instanceDetail.players(ping.online, ping.max)}
              </span>
            </>
          )}
          {isOffline && <span style={{ color: 'var(--ink-4)' }}>{t.instanceDetail.offline}</span>}
        </div>
      </div>
      {/* Online indicator dot */}
      <div
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          flexShrink: 0,
          background:
            ping === 'loading' ? 'var(--border-r)' : isOnline ? 'var(--grass)' : 'var(--lava)',
          transition: 'background 300ms',
        }}
      />
      <Button
        variant="secondary"
        size="sm"
        onClick={copy}
        style={{ fontSize: 11, color: copied ? 'var(--grass)' : 'var(--ink-3)' }}
      >
        {copied ? t.instanceDetail.copied : t.instanceDetail.copyIp}
      </Button>
      {onShortcut && <ShortcutButton onCreate={onShortcut} />}
      {onJoin && (
        <Button
          variant="primary"
          size="sm"
          onClick={onJoin}
          title={t.instanceDetail.quickPlayServerTip}
          style={{ fontSize: 11 }}
        >
          {t.instanceDetail.join}
        </Button>
      )}
    </div>
  )
}

function EmptyMsg({ msg, sub }: { msg: string; sub: string }) {
  return (
    <div className="detail-empty">
      <div
        style={{
          width: 34,
          height: 34,
          borderRadius: 'calc(var(--radius) * 1.125)',
          background: 'var(--accent-tint)',
          border: '1px solid color-mix(in srgb, var(--accent) 38%, transparent)',
          margin: '0 auto 14px',
          boxShadow: '0 0 22px color-mix(in srgb, var(--accent) 18%, transparent)',
        }}
      />
      <div
        style={{
          fontSize: 13,
          fontWeight: 750,
          color: 'var(--ink-2)',
          letterSpacing: '.04em',
          marginBottom: 6,
        }}
      >
        {msg}
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>{sub}</div>
    </div>
  )
}

function WorldRow({
  world,
  isBusy,
  onDelete,
  onBackup,
  onPlay,
  onShortcut,
}: {
  world: WorldEntry
  isBusy: boolean
  onDelete: () => void
  onBackup?: () => void
  onPlay?: () => void
  onShortcut?: () => Promise<unknown>
}) {
  const t = useT()
  const td = t.instanceDetail
  const [confirm, setConfirm] = useState(false)
  const [backing, setBacking] = useState(false)
  return (
    <div
      className="detail-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '9px 16px',
        borderBottom: '1px solid var(--line)',
        opacity: isBusy ? 0.5 : 1,
      }}
    >
      <div
        style={{
          width: 36,
          height: 36,
          background: 'var(--surface-2)',
          border: '1px solid var(--border-r)',
          borderRadius: 'var(--radius-sm)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          fontSize: 18,
        }}
      >
        🌍
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: 'var(--ink)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {world.name}
        </div>
        <div
          style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2, display: 'flex', gap: 10 }}
        >
          <span>{formatDate(world.lastModified, td)}</span>
          {world.sizeKb > 0 && (
            <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
              {formatSize(world.sizeKb)}
            </span>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 5 }}>
        {onShortcut && <ShortcutButton onCreate={onShortcut} />}
        {onPlay && (
          <Button
            variant="primary"
            size="sm"
            onClick={onPlay}
            disabled={isBusy}
            title={td.quickPlayWorldTip}
            style={{ fontSize: 11, padding: '3px 10px' }}
          >
            {td.play}
          </Button>
        )}
        {onBackup && (
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              setBacking(true)
              await onBackup()
              setBacking(false)
            }}
            disabled={isBusy || backing}
            style={{
              fontSize: 11,
              color: 'var(--diamond)',
              background: 'none',
              border: '1px solid var(--diamond)',
              padding: '3px 9px',
              opacity: backing ? 0.6 : 1,
            }}
          >
            {backing ? td.backing : td.backup}
          </Button>
        )}
        {confirm ? (
          <div style={{ display: 'flex', gap: 5 }}>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirm(false)
                onDelete()
              }}
              disabled={isBusy}
              style={{ fontSize: 11, padding: '3px 10px' }}
            >
              {td.delete}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirm(false)}
              style={{ fontSize: 11, padding: '3px 10px' }}
            >
              {td.cancel}
            </Button>
          </div>
        ) : (
          <Button
            variant="danger"
            size="sm"
            onClick={() => setConfirm(true)}
            disabled={isBusy}
            style={{
              fontSize: 11,
              color: 'var(--ink-4)',
              background: 'none',
              border: '1px solid transparent',
              padding: '3px 8px',
            }}
            onMouseEnter={(e) => {
              ;(e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--lava)'
              ;(e.currentTarget as HTMLButtonElement).style.color = 'var(--lava)'
            }}
            onMouseLeave={(e) => {
              ;(e.currentTarget as HTMLButtonElement).style.borderColor = 'transparent'
              ;(e.currentTarget as HTMLButtonElement).style.color = 'var(--ink-4)'
            }}
          >
            {td.delete}
          </Button>
        )}
      </div>
    </div>
  )
}

function ScreenshotThumb({ shot, onClick }: { shot: ScreenshotEntry; onClick: () => void }) {
  const t = useT()
  const [hover, setHover] = useState(false)
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        borderRadius: 'var(--radius-sm)',
        overflow: 'hidden',
        cursor: 'pointer',
        border: `1px solid ${hover ? 'var(--accent)' : 'var(--border-r)'}`,
        background: 'var(--surface-2)',
        aspectRatio: '16 / 9',
        transition: 'border-color 120ms',
      }}
    >
      {shot.dataUrl ? (
        <img
          src={shot.dataUrl}
          alt={shot.filename}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 20,
          }}
        >
          📷
        </div>
      )}
      {hover && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(0,0,0,.55)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            padding: 6,
          }}
        >
          <div style={{ fontSize: 10, fontWeight: 700, color: '#fff', letterSpacing: '.10em' }}>
            {t.instanceDetail.open}
          </div>
          <div
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 9,
              color: 'rgba(255,255,255,.6)',
              textAlign: 'center',
              lineHeight: 1.3,
              wordBreak: 'break-all',
            }}
          >
            {shot.sizeKb} KB
          </div>
        </div>
      )}
    </div>
  )
}

function UpdateRow({
  entry,
  disabled,
  onToggleLock,
}: {
  entry: ModUpdateEntry
  disabled: boolean
  onToggleLock: () => void
}) {
  const t = useT()
  const updateTypeLabel: Record<string, string> = {
    mod: t.instanceDetail.typeMod,
    resourcepack: t.instanceDetail.typeResourcePack,
    shader: t.instanceDetail.typeShader,
    datapack: t.instanceDetail.typeDatapack,
  }
  const displayName = entry.filename.replace(/\.(jar|zip)(\.disabled)?$/, '').replace(/-\d.*$/, '')
  const typeColor = (TYPE_COLOR as Record<string, string>)[entry.contentType] ?? 'var(--ink-4)'
  return (
    <div
      className="detail-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 14px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          flexShrink: 0,
          background: entry.hasUpdate ? 'var(--gold)' : 'var(--grass)',
        }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: 'var(--ink)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          {entry.contentType && entry.contentType !== 'mod' && (
            <span
              style={{
                fontSize: 9,
                fontWeight: 600,
                letterSpacing: '.04em',
                textTransform: 'uppercase',
                color: typeColor,
                border: `1px solid ${typeColor}`,
                borderRadius: 'var(--radius-sm)',
                padding: '0 4px',
                flexShrink: 0,
              }}
            >
              {updateTypeLabel[entry.contentType] ?? entry.contentType}
            </span>
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName}</span>
        </div>
        <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 1 }}>
          {entry.hasUpdate ? (
            <span>
              {t.instanceDetail.updateAvailable} -{' '}
              <span style={{ color: 'var(--gold)', fontWeight: 600 }}>
                {entry.latestVersionName}
              </span>
            </span>
          ) : (
            <span style={{ color: 'var(--grass)' }}>{t.instanceDetail.upToDate}</span>
          )}
        </div>
      </div>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={onToggleLock}>
        {entry.updateLocked ? t.instanceDetail.unlockUpdates : t.instanceDetail.lockUpdates}
      </Button>
      {entry.hasUpdate && !entry.updateLocked && (
        <div
          style={{
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: '.10em',
            padding: '2px 7px',
            borderRadius: 'var(--radius-sm)',
            background: 'color-mix(in srgb, var(--gold) 20%, transparent)',
            color: 'var(--gold)',
            border: '1px solid var(--gold)',
          }}
        >
          {t.instanceDetail.update}
        </div>
      )}
    </div>
  )
}

function dependencySummary(entry: ContentEntry, t: T['instanceDetail']) {
  const parents = entry.requiredBy?.length ? t.requiredBy + ' ' + entry.requiredBy.join(', ') : ''
  return (
    [parents, entry.dependencyInfoIncomplete ? t.dependenciesUnknown : '']
      .filter(Boolean)
      .join('. ') || t.noDependents
  )
}

function ContentRow({
  entry,
  isBusy,
  selected,
  onSelect,
  onToggle,
  onDelete,
}: {
  entry: ContentEntry
  isBusy: boolean
  selected?: boolean
  onSelect?: () => void
  onToggle: () => void
  onDelete: () => void
}) {
  const t = useT()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const color = TYPE_COLOR[entry.type]
  const isFolder = !entry.filename.includes('.')

  return (
    <div
      className="detail-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '7px 14px',
        borderBottom: '1px solid var(--line)',
        opacity: isBusy ? 0.5 : 1,
        transition: 'opacity 150ms',
        background: selected ? 'var(--accent-tint)' : undefined,
      }}
    >
      {/* Checkbox */}
      {onSelect && (
        <input
          type="checkbox"
          checked={!!selected}
          onChange={onSelect}
          style={{
            cursor: 'pointer',
            flexShrink: 0,
            accentColor: 'var(--accent)',
            width: 14,
            height: 14,
          }}
        />
      )}
      {/* Icon */}
      <div
        style={{
          width: 34,
          height: 34,
          flexShrink: 0,
          borderRadius: 'var(--radius-sm)',
          overflow: 'hidden',
          background: entry.enabled
            ? 'color-mix(in srgb, ' + color + ' 18%, var(--surface-2))'
            : 'var(--surface-2)',
          border: `1px solid ${entry.enabled ? color : 'var(--border-r)'}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          imageRendering: 'pixelated',
        }}
      >
        {entry.iconDataUrl ? (
          <img
            src={entry.iconDataUrl}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              imageRendering: 'pixelated',
            }}
          />
        ) : (
          <TypeIcon type={entry.type} color={entry.enabled ? color : 'var(--ink-4)'} />
        )}
      </div>

      {/* Name + meta */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: entry.enabled ? 'var(--ink)' : 'var(--ink-4)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {entry.displayName}
        </div>
        {entry.type === 'mod' && <small>{dependencySummary(entry, t.instanceDetail)}</small>}
        <div
          style={{
            fontSize: 10,
            color: 'var(--ink-4)',
            marginTop: 1,
            display: 'flex',
            gap: 6,
            alignItems: 'center',
          }}
        >
          <span
            style={{
              color,
              fontWeight: 600,
              textTransform: 'uppercase',
              fontSize: 9,
              letterSpacing: '.04em',
            }}
          >
            {entry.type === 'resourcepack'
              ? t.instanceDetail.typeResourcePack
              : entry.type === 'datapack'
                ? t.instanceDetail.typeDatapack
                : entry.type === 'shader'
                  ? t.instanceDetail.typeShader
                  : t.instanceDetail.typeMod}
          </span>
          {entry.sizeKb > 0 && (
            <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
              {entry.sizeKb >= 1024
                ? `${(entry.sizeKb / 1024).toFixed(1)} MB`
                : `${entry.sizeKb} KB`}
            </span>
          )}
          {!entry.enabled && (
            <span style={{ color: 'var(--gold)' }}>{t.instanceDetail.disabled}</span>
          )}
        </div>
      </div>

      {/* Toggle (only for non-folder file entries) */}
      {!isFolder ? (
        <button
          onClick={onToggle}
          disabled={isBusy}
          title={entry.enabled ? t.instanceDetail.disable : t.instanceDetail.enable}
          style={{
            width: 36,
            height: 20,
            flexShrink: 0,
            background: entry.enabled ? color : 'var(--surface-3)',
            border: `1px solid ${entry.enabled ? color : 'var(--border-r)'}`,
            borderRadius: 'var(--radius-lg)',
            cursor: 'pointer',
            position: 'relative',
            transition: 'background 150ms',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 2,
              left: entry.enabled ? 18 : 2,
              width: 14,
              height: 14,
              background: '#fff',
              borderRadius: '50%',
              transition: 'left 150ms',
              boxShadow: '0 1px 3px rgba(0,0,0,.3)',
            }}
          />
        </button>
      ) : (
        <div style={{ width: 36, flexShrink: 0 }} />
      )}

      {/* Delete */}
      {confirmDelete ? (
        <div style={{ display: 'flex', gap: 4 }}>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setConfirmDelete(false)
              onDelete()
            }}
            disabled={isBusy}
            style={{ fontSize: 11, padding: '2px 8px' }}
          >
            {t.instanceDetail.delete}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setConfirmDelete(false)}
            style={{ fontSize: 11, padding: '2px 8px' }}
          >
            {t.instanceDetail.cancel}
          </Button>
        </div>
      ) : (
        <Button
          variant="danger"
          size="icon"
          onClick={() => setConfirmDelete(true)}
          disabled={isBusy}
          title={t.instanceDetail.delete}
          style={{
            width: 24,
            height: 24,
            flexShrink: 0,
            background: 'none',
            border: '1px solid transparent',
            color: 'var(--ink-4)',
            fontSize: 14,
            lineHeight: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onMouseEnter={(e) => {
            const btn = (e.target as HTMLElement).closest('button')!
            btn.style.borderColor = 'var(--lava)'
            btn.style.color = 'var(--lava)'
          }}
          onMouseLeave={(e) => {
            const btn = (e.target as HTMLElement).closest('button')!
            btn.style.borderColor = 'transparent'
            btn.style.color = 'var(--ink-4)'
          }}
        >
          ✕
        </Button>
      )}
    </div>
  )
}

function TypeIcon({ type, color }: { type: ContentType; color: string }) {
  if (type === 'mod') {
    return (
      <div style={{ width: 14, height: 14, background: color, borderRadius: 'var(--radius-sm)' }} />
    )
  }
  if (type === 'resourcepack') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect
          x="2"
          y="2"
          width="12"
          height="12"
          rx="1"
          stroke={color}
          strokeWidth="1.5"
          fill="none"
        />
        <circle cx="5.5" cy="5.5" r="1.5" fill={color} />
        <path d="M2 11 L5 8 L8 10 L11 7 L14 11" stroke={color} strokeWidth="1.5" fill="none" />
      </svg>
    )
  }
  if (type === 'shader') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="3" fill={color} />
        <line x1="8" y1="1" x2="8" y2="3" stroke={color} strokeWidth="1.5" />
        <line x1="8" y1="13" x2="8" y2="15" stroke={color} strokeWidth="1.5" />
        <line x1="1" y1="8" x2="3" y2="8" stroke={color} strokeWidth="1.5" />
        <line x1="13" y1="8" x2="15" y2="8" stroke={color} strokeWidth="1.5" />
        <line x1="3.05" y1="3.05" x2="4.46" y2="4.46" stroke={color} strokeWidth="1.5" />
        <line x1="11.54" y1="11.54" x2="12.95" y2="12.95" stroke={color} strokeWidth="1.5" />
        <line x1="12.95" y1="3.05" x2="11.54" y2="4.46" stroke={color} strokeWidth="1.5" />
        <line x1="4.46" y1="11.54" x2="3.05" y2="12.95" stroke={color} strokeWidth="1.5" />
      </svg>
    )
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <rect
        x="3"
        y="2"
        width="10"
        height="12"
        rx="1"
        stroke={color}
        strokeWidth="1.5"
        fill="none"
      />
      <line x1="6" y1="5" x2="10" y2="5" stroke={color} strokeWidth="1.2" />
      <line x1="6" y1="8" x2="10" y2="8" stroke={color} strokeWidth="1.2" />
      <line x1="6" y1="11" x2="9" y2="11" stroke={color} strokeWidth="1.2" />
    </svg>
  )
}

function PlaytimeChart({ log }: { log: Record<string, number> }) {
  const t = useT()
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (6 - i))
    const key = d.toISOString().split('T')[0]
    const mins = Math.round((log[key] ?? 0) / 60)
    const label = i === 6 ? t.instanceDetail.today : d.toLocaleDateString([], { weekday: 'short' })
    return { key, mins, label, isToday: i === 6 }
  })
  const max = Math.max(...days.map((d) => d.mins), 1)
  const totalMins = days.reduce((s, d) => s + d.mins, 0)
  if (totalMins === 0) return null
  return (
    <div
      style={{ marginTop: 8, display: 'flex', gap: 3, alignItems: 'flex-end', height: 36 }}
      title={t.instanceDetail.weekMinutes(totalMins)}
    >
      {days.map((d) => (
        <div
          key={d.key}
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 2,
          }}
        >
          <div
            title={d.mins > 0 ? t.instanceDetail.minutesOnDay(d.mins, d.label) : d.label}
            style={{
              width: '100%',
              minHeight: 2,
              height: `${Math.max(2, (d.mins / max) * 24)}px`,
              background: d.isToday
                ? 'var(--accent)'
                : d.mins > 0
                  ? 'var(--surface-3)'
                  : 'var(--surface-2)',
              borderRadius: 'var(--radius-sm)',
            }}
          />
          <div style={{ fontSize: 8, color: 'var(--ink-4)' }}>
            {d.label.slice(0, 2).toUpperCase()}
          </div>
        </div>
      ))}
    </div>
  )
}
