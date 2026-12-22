import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import { UploadLogButton } from '@/components/sharing/UploadLogButton'
import { Button } from '@/components/ui/Button'
import { X } from '@/components/ui/Icon'
import { useT } from '@/i18n'
import type { CrashDiagnosis } from '@/lib/crash-assistant'
import { useScrollLock } from '@/lib/use-scroll-lock'

export type CrashDetails = {
  instanceId: string
  text: string
  diagnosticText: string
  lastLines: string[]
  code: number | null
  error?: string
  reportFileName?: string
  diagnosis: CrashDiagnosis
}

type Props = {
  crash: CrashDetails
  instanceName: string
  onClose: () => void
  onAction: (action: CrashDiagnosis['action']) => void
  canEdit: boolean
}

export function CrashReportModal({ crash, instanceName, onClose, onAction, canEdit }: Props) {
  useScrollLock()
  const { home, crashAssistant: t } = useT()
  const { diagnosis, reportFileName, lastLines, code, error } = crash
  const action = canEdit ? diagnosis.action : 'logs'
  const advice = t[diagnosis.kind]
  const [copied, setCopied] = useState<'text' | 'diagnosticText' | 'failed'>()

  async function copy(key: 'text' | 'diagnosticText') {
    try {
      await navigator.clipboard.writeText(crash[key])
      setCopied(key)
    } catch {
      setCopied('failed')
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="theme-overlay" />
        <Dialog.Content
          className="ni-dialog theme-dialog"
          style={{ width: 'min(760px, calc(100vw - 32px))' }}
        >
          <div className="theme-dialog-header" style={{ padding: '20px 24px', flexShrink: 0 }}>
            <div style={{ minWidth: 0 }}>
              <Dialog.Title className="theme-dialog-title">{home.crashTitle}</Dialog.Title>
              <Dialog.Description
                className="theme-dialog-subtitle"
                style={{ overflowWrap: 'anywhere' }}
              >
                {instanceName} · {home.exitCode(code ?? home.unknownError)}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button size="icon" variant="ghost" aria-label={t.close}>
                <X size={18} />
              </Button>
            </Dialog.Close>
          </div>
          <div
            style={{
              overflowY: 'auto',
              padding: '20px 24px',
              overflowWrap: 'anywhere',
              userSelect: 'text',
            }}
          >
            <section aria-label={t.title}>
              <div style={{ color: 'var(--accent)', fontWeight: 700, fontSize: 13 }}>{t.title}</div>
              <h3 style={{ fontSize: 21, fontWeight: 700, color: 'var(--ink)', margin: '6px 0' }}>
                {advice.title}
                {diagnosis.kind === 'missing' && (
                  <code
                    style={{
                      marginLeft: 10,
                      fontSize: 16,
                      color: 'var(--accent)',
                      background: 'var(--accent-tint)',
                      padding: '2px 7px',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    {diagnosis.dependency}
                  </code>
                )}
              </h3>
              <p
                style={{
                  color: 'var(--ink-2)',
                  fontSize: 14,
                  lineHeight: 1.55,
                  margin: '0 0 16px',
                }}
              >
                {advice.hint}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Button variant="primary" onClick={() => onAction(action)}>
                  {t[action]}
                </Button>
                {action === 'search' && <Button onClick={() => onAction('mods')}>{t.mods}</Button>}
                {action !== 'logs' && (
                  <Button onClick={() => onAction('logs')}>{home.openLogs}</Button>
                )}
                {action !== 'folder' && (
                  <Button variant="ghost" onClick={() => onAction('folder')}>
                    {home.openFolder}
                  </Button>
                )}
              </div>
            </section>
            <details
              open={diagnosis.kind === 'unknown'}
              style={{
                marginTop: 20,
                borderTop: '1px solid var(--border-r)',
                paddingTop: 16,
                color: 'var(--ink-2)',
                fontSize: 13,
              }}
            >
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t.details}</summary>
              {error && <p>{home.errorLine(error)}</p>}
              {reportFileName && lastLines.length > 0 && (
                <>
                  <h4>{home.lastGameOutput}</h4>
                  <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{lastLines.join('\n')}</pre>
                </>
              )}
              {reportFileName && <h4>{home.reportLine(reportFileName)}</h4>}
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.5 }}>
                {crash.text}
              </pre>
            </details>
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              borderTop: '1px solid var(--border-r)',
              padding: '14px 24px',
            }}
          >
            <Button size="sm" onClick={() => void copy('text')}>
              {copied === 'text' ? home.copied : home.copyReport}
            </Button>
            <Button size="sm" onClick={() => void copy('diagnosticText')}>
              {copied === 'diagnosticText' ? home.copied : home.copyDiagnostics}
            </Button>
            <UploadLogButton
              instanceId={crash.instanceId}
              source={reportFileName ? 'crash' : 'latest'}
            />
            {copied === 'failed' && <span role="alert">{t.copyFailed}</span>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
