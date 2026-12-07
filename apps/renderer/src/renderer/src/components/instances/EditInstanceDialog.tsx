import { useState, useEffect, useRef, useId } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type React from 'react'
import type { Instance, ModLoader, JavaInstallation, DuplicateInstanceOptions } from '@refract/core'
import { compressImage } from '@/lib/image'
import { McVersionSelect } from './McVersionSelect'
import { Button } from '@/components/ui/Button'
import { api, type InstanceSnapshot } from '@/lib/api'
import { useT } from '@/i18n'

type T = ReturnType<typeof useT>

const MOD_LOADERS: Array<{ value: ModLoader | ''; label: (t: T) => string }> = [
  { value: '', label: (t) => t.editInst.vanilla },
  { value: 'fabric', label: () => 'Fabric' },
  { value: 'forge', label: () => 'Forge' },
  { value: 'quilt', label: () => 'Quilt' },
  { value: 'neoforge', label: () => 'NeoForge' },
]

const ALL_PRESETS = [1, 2, 4, 8, 16, 32, 64]

type DuplicateFlag = Exclude<keyof DuplicateInstanceOptions, 'name'>

const DEFAULT_DUPLICATE_OPTIONS: Required<Omit<DuplicateInstanceOptions, 'name'>> = {
  copyMods: true,
  copyConfiguration: true,
  copyResourcePacks: true,
  copyShaderPacks: true,
  copyDatapacks: true,
  copySaves: false,
  copyGameOptions: false,
  copyServers: false,
  copyScreenshots: false,
  keepPlaytime: false,
}

interface Props {
  instance: Instance | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (id: string, patch: Partial<Instance>) => Promise<void>
  onDelete?: (id: string) => Promise<void>
  onRepair?: (id: string) => void
  onDuplicate?: (id: string, options: DuplicateInstanceOptions) => Promise<void>
  onSnapshotRestore?: (id: string, snapshotId: string) => Promise<void>
}

const IrisLogo = () => (
  <svg
    viewBox="-110 -110 220 220"
    xmlns="http://www.w3.org/2000/svg"
    style={{
      width: 34,
      height: 34,
      flexShrink: 0,
      filter: 'drop-shadow(0 2px 6px var(--ni-p-glow, var(--accent-tint)))',
    }}
  >
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#5316D4" />
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#3D0FA3" transform="rotate(30)" />
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#8A52FF" transform="rotate(60)" />
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#3D0FA3" transform="rotate(90)" />
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#5316D4" transform="rotate(120)" />
    <polygon points="0,-92 14,0 0,92 -14,0" fill="#8A52FF" transform="rotate(150)" />
    <circle r="24" fill="#1B044F" />
    <circle r="6" fill="#ECE4FF" />
  </svg>
)

export function EditInstanceDialog({
  instance,
  open,
  onOpenChange,
  onSave,
  onDelete,
  onRepair,
  onDuplicate,
  onSnapshotRestore,
}: Props) {
  const t = useT()
  const nameId = useId()
  const verId = useId()
  const grpId = useId()
  const notesId = useId()
  const duplicateNameId = useId()
  const javaId = useId()
  const argsId = useId()
  const pinId = useId()

  const [name, setName] = useState('')
  const [mcVersion, setMcVersion] = useState('1.21.1')
  const [showSnapshots, setSnap] = useState(false)
  const [modLoader, setModLoader] = useState<ModLoader | ''>('')
  const [loaderVersion, setLoaderVersion] = useState('')
  const [loaderVersions, setLoaderVersions] = useState<string[]>([])
  const [loaderVersionRecommended, setLoaderVersionRecommended] = useState<string | undefined>()
  const [loaderVersionsLoading, setLoaderVersionsLoading] = useState(false)
  const [memGB, setMemGB] = useState(2)
  const [coverImage, setCoverImage] = useState('')
  const [pinned, setPinned] = useState(false)
  const [groupId, setGroupId] = useState('')
  const [notes, setNotes] = useState('')
  const [javaPath, setJavaPath] = useState('')
  const [javaArgs, setJavaArgs] = useState('')
  const [resWidth, setResWidth] = useState('')
  const [resHeight, setResHeight] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [preLaunchCmd, setPreLaunchCmd] = useState('')
  const [postExitCmd, setPostExitCmd] = useState('')
  const [allInstances, setAllInstances] = useState<Instance[]>([])
  const [optSource, setOptSource] = useState('')
  const [optServers, setOptServers] = useState(false)
  const [optBusy, setOptBusy] = useState(false)
  const [optMsg, setOptMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [javas, setJavas] = useState<JavaInstallation[]>([])
  const [loading, setLoading] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [maxRamGb, setMaxRamGb] = useState(16)
  const [previewHover, setPreviewHover] = useState(false)
  const [rollbackSnapshots, setRollbackSnapshots] = useState<InstanceSnapshot[]>([])
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const [snapshotMessage, setSnapshotMessage] = useState<string | null>(null)
  const [snapshotConfirm, setSnapshotConfirm] = useState<{
    id: string
    action: 'restore' | 'delete'
  } | null>(null)
  const [showDuplicateOptions, setShowDuplicateOptions] = useState(false)
  const [duplicateName, setDuplicateName] = useState('')
  const [duplicateOptions, setDuplicateOptions] = useState(DEFAULT_DUPLICATE_OPTIONS)
  const [templateName, setTemplateName] = useState('')
  const [templateFiles, setTemplateFiles] = useState({
    options: true,
    packs: false,
    servers: false,
  })
  const [templateMessage, setTemplateMessage] = useState('')
  const [duplicateError, setDuplicateError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const duplicatePanelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.config
      .get()
      .then((cfg) => {
        if (cfg.systemRamGb && cfg.systemRamGb > 1) setMaxRamGb(cfg.systemRamGb)
      })
      .catch(() => {})
  }, [])

  const memPresets = ALL_PRESETS.filter((g) => g <= maxRamGb)
  const fillPct = ((memGB - 1) / Math.max(maxRamGb - 1, 1)) * 100

  useEffect(() => {
    if (instance && open) {
      setName(instance.name)
      setMcVersion(instance.minecraftVersion)
      setSnap(false)
      setModLoader(instance.modLoader ?? '')
      setLoaderVersion(instance.modLoaderVersion ?? '')
      setMemGB(Math.max(1, Math.round(instance.memoryMb / 1024)))
      setCoverImage(instance.iconPath ?? '')
      setPinned(instance.pinned ?? false)
      setGroupId(instance.groupId ?? '')
      setNotes(instance.notes ?? '')
      setJavaPath(instance.javaPath ?? '')
      setJavaArgs(instance.javaArgs ?? '')
      setResWidth(instance.resolutionWidth ? String(instance.resolutionWidth) : '')
      setResHeight(instance.resolutionHeight ? String(instance.resolutionHeight) : '')
      setFullscreen(instance.fullscreen ?? false)
      setPreLaunchCmd(instance.preLaunchCommand ?? '')
      setPostExitCmd(instance.postExitCommand ?? '')
      setConfirmDelete(false)
      setOptSource('')
      setOptServers(false)
      setOptMsg(null)
      setRollbackSnapshots([])
      setSnapshotMessage(null)
      setSnapshotConfirm(null)
      setShowDuplicateOptions(false)
      setTemplateName(instance.name)
      setTemplateMessage('')
      setTemplateFiles({ options: true, packs: false, servers: false })
      setDuplicateName(`${instance.name} (copy)`)
      setDuplicateOptions(DEFAULT_DUPLICATE_OPTIONS)
      setDuplicateError(null)
      api.mc
        .java()
        .then(setJavas)
        .catch(() => setJavas([]))
      api.instance
        .list()
        .then(setAllInstances)
        .catch(() => setAllInstances([]))
      api.instance
        .snapshots(instance.id)
        .then(setRollbackSnapshots)
        .catch(() => setRollbackSnapshots([]))
    }
  }, [instance, open])

  useEffect(() => {
    if (!showDuplicateOptions) return
    const frame = window.requestAnimationFrame(() => {
      duplicatePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [showDuplicateOptions])

  useEffect(() => {
    setLoaderVersions([])
    setLoaderVersionRecommended(undefined)
    setLoaderVersionsLoading(false)
    if (
      modLoader !== 'forge' &&
      modLoader !== 'neoforge' &&
      modLoader !== 'fabric' &&
      modLoader !== 'quilt'
    )
      return
    let active = true
    setLoaderVersionsLoading(true)
    const p =
      modLoader === 'neoforge'
        ? api.mc.neoforgeVersions(mcVersion).then((v) => {
            if (active) setLoaderVersions(v)
          })
        : modLoader === 'fabric'
          ? api.mc.fabricVersions(mcVersion).then((v) => {
              if (active) setLoaderVersions(v)
            })
          : modLoader === 'quilt'
            ? api.mc.quiltVersions(mcVersion).then((v) => {
                if (active) setLoaderVersions(v)
              })
            : api.mc.forgeVersions(mcVersion).then(({ versions, recommended }) => {
                if (!active) return
                setLoaderVersions(versions)
                setLoaderVersionRecommended(recommended)
              })
    p.catch(() => {}).finally(() => {
      if (active) setLoaderVersionsLoading(false)
    })
    return () => {
      active = false
    }
  }, [modLoader, mcVersion])

  async function handleImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      setCoverImage(await compressImage(file))
    } catch {
      /* ignore */
    }
    e.target.value = ''
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!instance || !name.trim() || snapshotBusy) return
    setLoading(true)
    const versionChanged =
      mcVersion !== instance.minecraftVersion ||
      modLoader !== (instance.modLoader ?? '') ||
      loaderVersion !== (instance.modLoaderVersion ?? '')
    try {
      await onSave(instance.id, {
        name: name.trim(),
        minecraftVersion: mcVersion,
        modLoader: modLoader || null,
        modLoaderVersion: loaderVersion || null,
        memoryMb: memGB * 1024,
        iconPath: coverImage || undefined,
        pinned,
        groupId: groupId.trim() || undefined,
        notes: notes.trim() || null,
        javaPath: javaPath || undefined,
        javaArgs: javaArgs.trim() || undefined,
        resolutionWidth: Number(resWidth) > 0 ? Number(resWidth) : null,
        resolutionHeight: Number(resHeight) > 0 ? Number(resHeight) : null,
        fullscreen: fullscreen || null,
        preLaunchCommand: preLaunchCmd.trim() || null,
        postExitCommand: postExitCmd.trim() || null,
        ...(versionChanged && instance.isInstalled ? { isInstalled: false } : {}),
      })
      onOpenChange(false)
    } finally {
      setLoading(false)
    }
  }

  async function handleDelete() {
    if (!instance || !onDelete || snapshotBusy) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setLoading(true)
    try {
      await onDelete(instance.id)
      onOpenChange(false)
    } finally {
      setLoading(false)
    }
  }

  async function handleDuplicate() {
    if (!instance || !onDuplicate || loading || snapshotBusy) return
    if (!showDuplicateOptions) {
      setShowDuplicateOptions(true)
      setDuplicateError(null)
      return
    }
    if (!duplicateName.trim()) return
    setLoading(true)
    setDuplicateError(null)
    try {
      await onDuplicate(instance.id, { name: duplicateName.trim(), ...duplicateOptions })
      onOpenChange(false)
    } catch (error) {
      setDuplicateError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }

  const loaderLabel = MOD_LOADERS.find((l) => l.value === modLoader)?.label(t) ?? t.editInst.vanilla
  const displayName = name.trim() || t.editInst.instanceFallback
  const snapshotReason = (reason: string) =>
    reason === 'modpack_update'
      ? t.editInst.snapshotReasonModpack
      : reason === 'content_change'
        ? t.editInst.snapshotReasonContent
        : t.editInst.snapshotReasonRestore
  const snapshotSize = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.ceil(bytes / 1024))} KB`
  const duplicateChoices: Array<{ key: DuplicateFlag; label: string }> = [
    { key: 'copyMods', label: t.editInst.copyMods },
    { key: 'copyConfiguration', label: t.editInst.copyConfiguration },
    { key: 'copyResourcePacks', label: t.editInst.copyResourcePacks },
    { key: 'copyShaderPacks', label: t.editInst.copyShaderPacks },
    { key: 'copyDatapacks', label: t.editInst.copyDatapacks },
    { key: 'copySaves', label: t.editInst.copySaves },
    { key: 'copyGameOptions', label: t.editInst.copyGameOptions },
    { key: 'copyServers', label: t.editInst.copyServers },
    { key: 'copyScreenshots', label: t.editInst.copyScreenshots },
    { key: 'keepPlaytime', label: t.editInst.keepPlaytime },
  ]

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (!loading && !snapshotBusy) onOpenChange(v)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.65)', zIndex: 149 }}
        />
        <Dialog.Content
          aria-label={t.editInst.title}
          className="ni-dialog"
          onEscapeKeyDown={() => {
            if (!loading && !snapshotBusy) onOpenChange(false)
          }}
          onPointerDownOutside={() => {
            if (!loading && !snapshotBusy) onOpenChange(false)
          }}
        >
          {/* ── Header ── */}
          <div
            className="ni-dialog-header"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '20px 22px',
              borderBottom: '1px solid var(--border-r)',
              background: 'linear-gradient(var(--surface-2), var(--surface))',
              flexShrink: 0,
            }}
          >
            <IrisLogo />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
              <h2
                style={{
                  margin: 0,
                  fontSize: 20,
                  fontWeight: 850,
                  letterSpacing: '-.02em',
                  lineHeight: 1,
                  color: 'var(--ink)',
                }}
              >
                {t.editInst.title}
              </h2>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '.10em',
                  color: 'var(--ink-3)',
                  textTransform: 'uppercase',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {displayName}
              </span>
            </div>
            <button
              className="ni-close"
              onClick={() => {
                if (!loading && !snapshotBusy) onOpenChange(false)
              }}
              aria-label={t.editInst.close}
              type="button"
            >
              <svg
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          {/* ── Body ── */}
          <div className="ni-body" style={{ flex: 1, minHeight: 0 }}>
            {/* Left: live preview */}
            <aside
              className="ni-preview"
              style={{
                padding: '22px 20px',
                background: 'var(--surface-2)',
                borderRight: '1px solid var(--border-r)',
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
                overflowY: 'auto',
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  letterSpacing: '.12em',
                  textTransform: 'uppercase',
                  color: 'var(--ink-4)',
                }}
              >
                {t.editInst.livePreview}
              </div>

              {/* Preview card — clickable to pick image */}
              <div
                className="ni-preview-card"
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-r)',
                  borderRadius: 'var(--radius-xl)',
                  overflow: 'hidden',
                  boxShadow: 'var(--shadow-card)',
                  cursor: 'pointer',
                }}
                onClick={() => fileInputRef.current?.click()}
                onMouseEnter={() => setPreviewHover(true)}
                onMouseLeave={() => setPreviewHover(false)}
              >
                {/* Thumbnail */}
                <div
                  style={{
                    height: 128,
                    position: 'relative',
                    overflow: 'hidden',
                    background: 'linear-gradient(var(--sky-1, #3a2a66), var(--sky-2, #5a3fa6))',
                  }}
                >
                  {coverImage ? (
                    <img
                      src={coverImage}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      alt=""
                    />
                  ) : instance?.iconPath ? (
                    <img
                      src={instance.iconPath}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      alt=""
                    />
                  ) : (
                    <>
                      <div
                        style={{
                          position: 'absolute',
                          inset: 0,
                          backgroundImage:
                            'radial-gradient(1.5px 1.5px at 22% 30%, #fff8, transparent), radial-gradient(1.5px 1.5px at 64% 20%, #ffffffaa, transparent), radial-gradient(1.5px 1.5px at 80% 44%, #fff7, transparent), radial-gradient(1.5px 1.5px at 40% 16%, #fff6, transparent)',
                        }}
                      />
                      <div
                        style={{
                          position: 'absolute',
                          top: 16,
                          right: 18,
                          width: 26,
                          height: 26,
                          borderRadius: '50%',
                          background: 'var(--accent-hi, #8a52ff)',
                          boxShadow: '0 0 22px 4px var(--accent-tint)',
                        }}
                      />
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          bottom: 44,
                          height: 40,
                          opacity: 0.55,
                          background:
                            'linear-gradient(#2c1f4d,#2c1f4d) 6% 100%/14px 26px no-repeat, linear-gradient(#2c1f4d,#2c1f4d) 22% 100%/20px 38px no-repeat, linear-gradient(#2c1f4d,#2c1f4d) 44% 100%/16px 22px no-repeat, linear-gradient(#2c1f4d,#2c1f4d) 62% 100%/24px 32px no-repeat, linear-gradient(#2c1f4d,#2c1f4d) 84% 100%/16px 30px no-repeat',
                        }}
                      />
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          bottom: 0,
                          height: 46,
                          background:
                            'linear-gradient(#3aa05a,#3aa05a) 0 0/100% 9px no-repeat, linear-gradient(#7a5230,#5f3f24)',
                          boxShadow: 'inset 0 1px 0 #4fbf6e',
                        }}
                      />
                    </>
                  )}
                  {/* Hover overlay */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      background: 'rgba(0,0,0,.52)',
                      opacity: previewHover ? 1 : 0,
                      transition: 'opacity .14s',
                    }}
                  >
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        letterSpacing: '.10em',
                        color: '#fff',
                        textTransform: 'uppercase',
                      }}
                    >
                      {coverImage || instance?.iconPath
                        ? t.editInst.changeImage
                        : t.editInst.setImage}
                    </div>
                    <div style={{ fontSize: 10, color: 'rgba(255,255,255,.6)' }}>
                      {t.editInst.clickToBrowse}
                    </div>
                  </div>
                </div>

                {/* Card body */}
                <div
                  style={{
                    padding: '13px 14px 15px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                  }}
                >
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      letterSpacing: '-.01em',
                      color: 'var(--ink)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {displayName}
                  </div>
                  <div
                    style={{
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      fontSize: 11.5,
                      color: 'var(--ink-3)',
                      letterSpacing: '.02em',
                    }}
                  >
                    {t.editInst.mcVersionLine(mcVersion)}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 10.5,
                        fontWeight: 600,
                        letterSpacing: '.10em',
                        textTransform: 'uppercase',
                        color: 'var(--ni-p-deep, var(--accent-hi))',
                        background: 'var(--ni-p-tint, var(--accent-tint))',
                        border: '1px solid var(--ni-p-tint-2, var(--accent-tint))',
                        borderRadius: 'var(--radius-sm)',
                        padding: '3px 8px',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: 'var(--accent)',
                          flexShrink: 0,
                        }}
                      />
                      {loaderLabel}
                    </span>
                    <span
                      style={{
                        marginLeft: 'auto',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                        fontSize: 11,
                        color: 'var(--ink-3)',
                        border: '1px solid var(--border-r)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '3px 8px',
                        background: 'var(--bg)',
                      }}
                    >
                      {t.editInst.gbChip(memGB)}
                    </span>
                  </div>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleImagePick}
              />
            </aside>

            {/* Right: form */}
            <form
              id="ei-form"
              onSubmit={handleSubmit}
              style={{
                padding: '22px 24px 4px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 18,
              }}
            >
              {/* Name */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  htmlFor={nameId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.name}
                </label>
                <input
                  id={nameId}
                  className="ni-input"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              {/* Minecraft version */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <label
                    htmlFor={verId}
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '.10em',
                      textTransform: 'uppercase',
                      color: 'var(--ink-3)',
                    }}
                  >
                    {t.editInst.mcVersion}
                  </label>
                  <label className="ni-check">
                    <input
                      className="ni-check-input"
                      type="checkbox"
                      checked={showSnapshots}
                      onChange={(e) => setSnap(e.target.checked)}
                    />
                    <span className="ni-checkmark-box">
                      <svg
                        className="ni-checkmark"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m5 12 5 5 9-11" />
                      </svg>
                    </span>
                    <span className="ni-check-label">{t.editInst.snapshots}</span>
                  </label>
                </div>
                <div style={{ position: 'relative' }}>
                  <McVersionSelect
                    value={mcVersion}
                    onChange={(version) => {
                      if (version === mcVersion) return
                      setMcVersion(version)
                      setLoaderVersion('')
                    }}
                    selectClassName="ni-input"
                    showSnapshots={showSnapshots}
                    onShowSnapshotsChange={setSnap}
                    hideBuiltinCheckbox
                  />
                  <span
                    style={{
                      position: 'absolute',
                      right: 13,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      pointerEvents: 'none',
                      color: 'var(--ink-3)',
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </div>
              </div>

              {/* Mod loader */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.modLoader}
                </label>
                <div className="ni-seg">
                  {MOD_LOADERS.map((l) => (
                    <button
                      key={l.value}
                      type="button"
                      className="ni-seg-btn"
                      aria-pressed={modLoader === l.value ? 'true' : 'false'}
                      onClick={() => {
                        if (l.value === modLoader) return
                        setModLoader(l.value)
                        setLoaderVersion('')
                      }}
                    >
                      <span className="ni-glyph" />
                      {l.label(t)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Loader version picker — Fabric / Quilt / Forge / NeoForge */}
              {(modLoader === 'fabric' ||
                modLoader === 'quilt' ||
                modLoader === 'forge' ||
                modLoader === 'neoforge') && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '.10em',
                      textTransform: 'uppercase',
                      color: 'var(--ink-3)',
                    }}
                  >
                    {t.editInst.loaderVersion(
                      modLoader === 'neoforge'
                        ? 'NeoForge'
                        : modLoader === 'fabric'
                          ? 'Fabric'
                          : modLoader === 'quilt'
                            ? 'Quilt'
                            : 'Forge'
                    )}
                  </label>
                  <div style={{ position: 'relative' }}>
                    <select
                      className="ni-input"
                      value={loaderVersion}
                      onChange={(e) => setLoaderVersion(e.target.value)}
                      disabled={loaderVersionsLoading}
                    >
                      <option value="">
                        {loaderVersionsLoading ? t.editInst.loadingList : t.editInst.latestAuto}
                      </option>
                      {loaderVersions.map((v) => (
                        <option key={v} value={v}>
                          {v}
                          {v === loaderVersionRecommended ? t.editInst.recommendedStar : ''}
                        </option>
                      ))}
                    </select>
                    <span
                      style={{
                        position: 'absolute',
                        right: 13,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        pointerEvents: 'none',
                        color: 'var(--ink-3)',
                      }}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </span>
                  </div>
                </div>
              )}

              {/* Memory */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <label
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '.10em',
                      textTransform: 'uppercase',
                      color: 'var(--ink-3)',
                    }}
                  >
                    {t.editInst.memory(String(memGB))}
                  </label>
                  <span
                    style={{
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      fontSize: 12,
                      color: 'var(--ni-p-deep, var(--accent-hi))',
                      fontWeight: 600,
                    }}
                  >
                    {t.editInst.memAllocated(memGB)}
                  </span>
                </div>
                <input
                  className="ni-slider"
                  type="range"
                  min={1}
                  max={maxRamGb}
                  step={1}
                  value={memGB}
                  style={{ '--fill': `${fillPct}%` } as React.CSSProperties}
                  onChange={(e) => setMemGB(Number(e.target.value))}
                />
                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 3 }}>
                  {memPresets.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className="ni-preset"
                      aria-pressed={memGB === g ? 'true' : 'false'}
                      onClick={() => setMemGB(g)}
                    >
                      {t.editInst.gigShort(g)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Group */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  htmlFor={grpId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.group}
                </label>
                <input
                  id={grpId}
                  className="ni-input"
                  type="text"
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  placeholder={t.editInst.groupPlaceholder}
                  autoComplete="off"
                />
              </div>

              {/* Notes */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  htmlFor={notesId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.notes}
                </label>
                <textarea
                  id={notesId}
                  className="ni-input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t.editInst.notesPlaceholder}
                  rows={4}
                  style={{ resize: 'vertical', minHeight: 88, lineHeight: 1.5 }}
                />
                <div style={{ fontSize: 10.5, color: 'var(--ink-4)', lineHeight: 1.45 }}>
                  {t.editInst.notesHint}
                </div>
              </div>

              {/* Java override */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  htmlFor={javaId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.javaOverride}
                </label>
                <div style={{ position: 'relative' }}>
                  <select
                    id={javaId}
                    className="ni-input"
                    value={javaPath}
                    onChange={(e) => setJavaPath(e.target.value)}
                  >
                    <option value="">{t.editInst.javaAuto}</option>
                    {javas.map((j) => (
                      <option key={j.path} value={j.path}>
                        {t.editInst.javaVersion(j.version, j.vendor)}
                      </option>
                    ))}
                  </select>
                  <span
                    style={{
                      position: 'absolute',
                      right: 13,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      pointerEvents: 'none',
                      color: 'var(--ink-3)',
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </div>
              </div>

              {/* JVM args */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  htmlFor={argsId}
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.jvmArgs}
                </label>
                <input
                  id={argsId}
                  className="ni-input"
                  type="text"
                  value={javaArgs}
                  onChange={(e) => setJavaArgs(e.target.value)}
                  placeholder={t.editInst.jvmArgsPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                />
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 10,
                      color: 'var(--ink-4)',
                      alignSelf: 'center',
                      flexShrink: 0,
                      letterSpacing: '.10em',
                      fontWeight: 600,
                    }}
                  >
                    {t.editInst.presets}
                  </span>
                  {[
                    {
                      label: t.editInst.presetAikars,
                      args: '-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M -XX:+DisableExplicitGC -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1',
                    },
                    {
                      label: t.editInst.presetLowEnd,
                      args: '-XX:+UseSerialGC -XX:TieredStopAtLevel=1',
                    },
                  ].map((p) => (
                    <Button
                      key={p.label}
                      variant="secondary"
                      size="sm"
                      type="button"
                      onClick={() => setJavaArgs(p.args)}
                      style={{
                        fontSize: 10,
                        padding: '2px 8px',
                        height: 'auto',
                        borderRadius: 'var(--radius-sm)',
                        fontWeight: 600,
                      }}
                    >
                      {p.label}
                    </Button>
                  ))}
                  {javaArgs && (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() => setJavaArgs('')}
                      style={{
                        fontSize: 10,
                        padding: '2px 8px',
                        height: 'auto',
                        background: 'none',
                        color: 'var(--ink-4)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      {t.editInst.clearBtn}
                    </Button>
                  )}
                </div>
              </div>

              {/* Game window */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.gameWindow}
                </label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    className="ni-input"
                    type="number"
                    min={1}
                    step={1}
                    value={resWidth}
                    onChange={(e) => setResWidth(e.target.value)}
                    placeholder={`${t.editInst.windowWidth} (854)`}
                    disabled={fullscreen}
                    style={{ width: 130 }}
                    autoComplete="off"
                  />
                  <span style={{ color: 'var(--ink-4)', fontSize: 12 }}>×</span>
                  <input
                    className="ni-input"
                    type="number"
                    min={1}
                    step={1}
                    value={resHeight}
                    onChange={(e) => setResHeight(e.target.value)}
                    placeholder={`${t.editInst.windowHeight} (480)`}
                    disabled={fullscreen}
                    style={{ width: 130 }}
                    autoComplete="off"
                  />
                  <label className="ni-check" style={{ marginLeft: 6 }}>
                    <input
                      className="ni-check-input"
                      type="checkbox"
                      checked={fullscreen}
                      onChange={(e) => setFullscreen(e.target.checked)}
                    />
                    <span className="ni-checkmark-box">
                      <svg
                        className="ni-checkmark"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m5 12 5 5 9-11" />
                      </svg>
                    </span>
                    <span className="ni-check-label">{t.editInst.fullscreen}</span>
                  </label>
                </div>
              </div>

              {/* Launch hooks */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.hooks}
                </label>
                <input
                  className="ni-input"
                  type="text"
                  value={preLaunchCmd}
                  onChange={(e) => setPreLaunchCmd(e.target.value)}
                  placeholder={t.editInst.preLaunch}
                  autoComplete="off"
                  spellCheck={false}
                />
                <input
                  className="ni-input"
                  type="text"
                  value={postExitCmd}
                  onChange={(e) => setPostExitCmd(e.target.value)}
                  placeholder={t.editInst.postExit}
                  autoComplete="off"
                  spellCheck={false}
                />
                <div style={{ fontSize: 10, color: 'var(--ink-4)', lineHeight: 1.5 }}>
                  {t.editInst.hookHint}
                </div>
              </div>

              {/* Game options sync */}
              {allInstances.filter((i) => i.id !== instance?.id).length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '.10em',
                      textTransform: 'uppercase',
                      color: 'var(--ink-3)',
                    }}
                  >
                    {t.editInst.optionsSync}
                  </label>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', flex: 1, minWidth: 160 }}>
                      <select
                        className="ni-input"
                        value={optSource}
                        onChange={(e) => {
                          setOptSource(e.target.value)
                          setOptMsg(null)
                        }}
                      >
                        <option value="">{t.editInst.optionsSyncPick}</option>
                        {allInstances
                          .filter((i) => i.id !== instance?.id)
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <label className="ni-check">
                      <input
                        className="ni-check-input"
                        type="checkbox"
                        checked={optServers}
                        onChange={(e) => setOptServers(e.target.checked)}
                      />
                      <span className="ni-checkmark-box">
                        <svg
                          className="ni-checkmark"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="m5 12 5 5 9-11" />
                        </svg>
                      </span>
                      <span className="ni-check-label">{t.editInst.optionsSyncServers}</span>
                    </label>
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={!optSource || optBusy}
                      onClick={async () => {
                        if (!instance || !optSource || optBusy) return
                        setOptBusy(true)
                        setOptMsg(null)
                        try {
                          const files = await api.mc.copyGameOptions(
                            optSource,
                            instance.id,
                            optServers
                          )
                          setOptMsg({
                            ok: true,
                            text: t.editInst.optionsSyncDone(files.join(', ')),
                          })
                        } catch (e) {
                          setOptMsg({ ok: false, text: e instanceof Error ? e.message : String(e) })
                        } finally {
                          setOptBusy(false)
                        }
                      }}
                      style={{ fontSize: 11 }}
                    >
                      {optBusy ? t.editInst.optionsSyncCopying : t.editInst.optionsSyncCopy}
                    </Button>
                  </div>
                  {optMsg && (
                    <div
                      style={{ fontSize: 11, color: optMsg.ok ? 'var(--grass)' : 'var(--lava)' }}
                    >
                      {optMsg.text}
                    </div>
                  )}
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', lineHeight: 1.5 }}>
                    {t.editInst.optionsSyncHint}
                  </div>
                </div>
              )}

              {/* Persistent rollback snapshots */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    letterSpacing: '.10em',
                    textTransform: 'uppercase',
                    color: 'var(--ink-3)',
                  }}
                >
                  {t.editInst.rollbackSnapshots}
                </label>
                {rollbackSnapshots.length === 0 ? (
                  <div
                    style={{
                      padding: '10px 12px',
                      border: '1px solid var(--border-r)',
                      borderRadius: 'var(--radius-lg)',
                      background: 'var(--surface-2)',
                      fontSize: 11,
                      color: 'var(--ink-4)',
                    }}
                  >
                    {t.editInst.noRollbackSnapshots}
                  </div>
                ) : (
                  rollbackSnapshots.map((snapshot) => (
                    <div
                      key={snapshot.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        border: '1px solid var(--border-r)',
                        borderRadius: 'var(--radius-lg)',
                        background: 'var(--surface-2)',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 650, color: 'var(--ink)' }}>
                          {snapshotReason(snapshot.reason)}
                        </div>
                        <div style={{ marginTop: 3, fontSize: 10, color: 'var(--ink-4)' }}>
                          {new Date(snapshot.createdAt).toLocaleString()} ·{' '}
                          {snapshotSize(snapshot.sizeBytes)}
                        </div>
                      </div>
                      {onSnapshotRestore && (
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          disabled={snapshotBusy}
                          onClick={async () => {
                            if (!instance || snapshotBusy) return
                            if (
                              snapshotConfirm?.id !== snapshot.id ||
                              snapshotConfirm.action !== 'restore'
                            ) {
                              setSnapshotConfirm({ id: snapshot.id, action: 'restore' })
                              return
                            }
                            setSnapshotBusy(true)
                            setSnapshotMessage(null)
                            try {
                              await onSnapshotRestore(instance.id, snapshot.id)
                              onOpenChange(false)
                            } catch (error) {
                              setSnapshotMessage(
                                error instanceof Error ? error.message : String(error)
                              )
                            } finally {
                              setSnapshotBusy(false)
                              setSnapshotConfirm(null)
                            }
                          }}
                        >
                          {snapshotConfirm?.id === snapshot.id &&
                          snapshotConfirm.action === 'restore'
                            ? t.editInst.confirmRestore
                            : t.editInst.restoreSnapshot}
                        </Button>
                      )}
                      <Button
                        variant="danger"
                        size="sm"
                        type="button"
                        disabled={snapshotBusy}
                        onClick={async () => {
                          if (!instance || snapshotBusy) return
                          if (
                            snapshotConfirm?.id !== snapshot.id ||
                            snapshotConfirm.action !== 'delete'
                          ) {
                            setSnapshotConfirm({ id: snapshot.id, action: 'delete' })
                            return
                          }
                          setSnapshotBusy(true)
                          setSnapshotMessage(null)
                          try {
                            await api.instance.deleteSnapshot(instance.id, snapshot.id)
                            setRollbackSnapshots((current) =>
                              current.filter((item) => item.id !== snapshot.id)
                            )
                          } catch (error) {
                            setSnapshotMessage(
                              error instanceof Error ? error.message : String(error)
                            )
                          } finally {
                            setSnapshotBusy(false)
                            setSnapshotConfirm(null)
                          }
                        }}
                      >
                        {snapshotConfirm?.id === snapshot.id && snapshotConfirm.action === 'delete'
                          ? t.editInst.confirmSnapshotDelete
                          : t.editInst.deleteSnapshot}
                      </Button>
                    </div>
                  ))
                )}
                {snapshotMessage && (
                  <div role="alert" style={{ fontSize: 11, color: 'var(--lava)' }}>
                    {snapshotMessage}
                  </div>
                )}
                <div style={{ fontSize: 10, color: 'var(--ink-4)', lineHeight: 1.5 }}>
                  {t.editInst.rollbackHint}
                </div>
              </div>

              {showDuplicateOptions && onDuplicate && (
                <div
                  ref={duplicatePanelRef}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                    padding: 14,
                    border: '1px solid var(--border-r)',
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--surface-2)',
                  }}
                >
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '.10em',
                      color: 'var(--ink-3)',
                      textTransform: 'uppercase',
                    }}
                  >
                    {t.editInst.copyOptions}
                  </div>
                  <label
                    htmlFor={duplicateNameId}
                    style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--ink-3)' }}
                  >
                    {t.editInst.copyName}
                  </label>
                  <input
                    id={duplicateNameId}
                    className="ni-input"
                    value={duplicateName}
                    onChange={(event) => setDuplicateName(event.target.value)}
                    autoComplete="off"
                  />
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: '9px 14px',
                    }}
                  >
                    {duplicateChoices.map((choice) => (
                      <label key={choice.key} className="ni-check">
                        <input
                          className="ni-check-input"
                          type="checkbox"
                          checked={duplicateOptions[choice.key]}
                          onChange={(event) =>
                            setDuplicateOptions((current) => ({
                              ...current,
                              [choice.key]: event.target.checked,
                            }))
                          }
                        />
                        <span className="ni-checkmark-box">
                          <svg
                            className="ni-checkmark"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="3.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="m5 12 5 5 9-11" />
                          </svg>
                        </span>
                        <span className="ni-check-label">{choice.label}</span>
                      </label>
                    ))}
                  </div>
                  <div style={{ fontSize: 10, lineHeight: 1.5, color: 'var(--ink-4)' }}>
                    {t.editInst.copyHint}
                  </div>
                  {duplicateError && (
                    <div role="alert" style={{ fontSize: 11, color: 'var(--lava)' }}>
                      {duplicateError}
                    </div>
                  )}
                </div>
              )}

              <details>
                <summary>{t.editInst.saveTemplate}</summary>
                <label>
                  {t.editInst.templateName}
                  <input
                    className="ni-input"
                    value={templateName}
                    maxLength={100}
                    onChange={(e) => setTemplateName(e.target.value)}
                  />
                </label>
                {(
                  [
                    ['options', t.editInst.copyGameOptions],
                    ['packs', t.editInst.copyResourcePacks],
                    ['servers', t.editInst.copyServers],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="ni-check">
                    <input
                      type="checkbox"
                      checked={templateFiles[key]}
                      onChange={(e) =>
                        setTemplateFiles((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                    />
                    {label}
                  </label>
                ))}
                <button
                  className="ni-btn ni-btn-soft"
                  type="button"
                  disabled={
                    loading ||
                    snapshotBusy ||
                    !templateName.trim() ||
                    !Object.values(templateFiles).some(Boolean)
                  }
                  onClick={async () => {
                    if (!instance) return
                    setLoading(true)
                    try {
                      await api.instance.saveTemplate(
                        instance.id,
                        templateName,
                        templateFiles.options,
                        templateFiles.packs,
                        templateFiles.servers
                      )
                      setTemplateMessage(t.editInst.templateSaved)
                    } catch (e) {
                      setTemplateMessage(String(e))
                    } finally {
                      setLoading(false)
                    }
                  }}
                >
                  {t.editInst.saveTemplate}
                </button>
                {templateMessage && <p role="status">{templateMessage}</p>}
              </details>

              {/* Pin toggle */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label htmlFor={pinId} className="ni-check" style={{ alignSelf: 'flex-start' }}>
                  <input
                    id={pinId}
                    className="ni-check-input"
                    type="checkbox"
                    checked={pinned}
                    onChange={(e) => setPinned(e.target.checked)}
                  />
                  <span className="ni-checkmark-box">
                    <svg
                      className="ni-checkmark"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="m5 12 5 5 9-11" />
                    </svg>
                  </span>
                  <span className="ni-check-label">{t.editInst.pin}</span>
                </label>
              </div>
            </form>
          </div>

          {/* ── Footer ── */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '16px 22px',
              borderTop: '1px solid var(--border-r)',
              background: 'var(--surface-2)',
              flexShrink: 0,
            }}
          >
            {/* Danger actions */}
            {onDelete && (
              <Button
                variant="danger"
                type="button"
                onClick={handleDelete}
                disabled={loading || snapshotBusy}
                style={{
                  height: 42,
                  padding: '0 14px',
                  borderRadius: 'var(--radius-lg)',
                  background: confirmDelete ? 'rgba(217,59,59,.25)' : 'rgba(217,59,59,.15)',
                  color: 'var(--lava, #d93b3b)',
                  border: confirmDelete
                    ? '1px solid rgba(217,59,59,.7)'
                    : '1px solid rgba(217,59,59,.5)',
                  fontSize: 13,
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                {confirmDelete ? t.editInst.confirmDelete : t.editInst.delete}
              </Button>
            )}
            {onRepair && instance?.isInstalled && (
              <button
                type="button"
                disabled={loading || snapshotBusy}
                onClick={() => {
                  if (instance) {
                    onOpenChange(false)
                    onRepair(instance.id)
                  }
                }}
                className="ni-btn ni-btn-soft"
              >
                {t.editInst.repair}
              </button>
            )}
            {onDuplicate && (
              <button
                type="button"
                disabled={
                  loading || snapshotBusy || (showDuplicateOptions && !duplicateName.trim())
                }
                onClick={() => void handleDuplicate()}
                className="ni-btn ni-btn-soft"
              >
                {showDuplicateOptions ? t.editInst.createCopy : t.editInst.duplicate}
              </button>
            )}
            <div style={{ flex: 1 }} />
            <button
              type="button"
              className="ni-btn ni-btn-ghost"
              disabled={loading || snapshotBusy}
              onClick={() => {
                if (!loading && !snapshotBusy) onOpenChange(false)
              }}
            >
              {t.editInst.cancel}
            </button>
            <button
              type="submit"
              form="ei-form"
              className="ni-btn ni-btn-primary"
              disabled={!name.trim() || loading || snapshotBusy}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                <polyline points="17 21 17 13 7 13 7 21" />
                <polyline points="7 3 7 8 15 8" />
              </svg>
              {loading ? t.editInst.saving : t.editInst.save}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
