import * as Dialog from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/Button'
import { X } from '@/components/ui/Icon'
import { useT } from '@/i18n'

type Props = {
  version: string
  notes?: string
  disabled: boolean
  onLater: () => void
  onSkip: () => void
  onUpdate: () => void
}

export function AppUpdateDialog({ version, notes, disabled, onLater, onSkip, onUpdate }: Props) {
  const t = useT()
  // The manifest starts with a version heading already covered by the dialog title.
  const changes = notes
    ?.trim()
    .replace(/^## Refract [^\n]+(?:\n|$)/, '')
    .trim()

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onLater()}>
      <Dialog.Portal>
        <Dialog.Overlay className="theme-overlay no-drag-region" />
        <Dialog.Content
          className="ni-dialog theme-dialog no-drag-region"
          style={{ width: 'min(680px, calc(100vw - 32px))' }}
        >
          <div className="theme-dialog-header" style={{ padding: '24px 24px 18px' }}>
            <div>
              <Dialog.Title className="theme-dialog-title" style={{ fontSize: 24 }}>
                Refract {t.titleBar.versionAvailable(version)}
              </Dialog.Title>
              <Dialog.Description className="theme-dialog-subtitle">
                {t.appUpdateStatus.whatsNew}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button size="icon" variant="ghost" aria-label={t.titleBar.later}>
                <X size={18} />
              </Button>
            </Dialog.Close>
          </div>
          <div
            tabIndex={0}
            style={{
              overflowY: 'auto',
              overflowWrap: 'anywhere',
              padding: '20px 26px',
              fontSize: 14,
              lineHeight: 1.6,
              color: 'var(--ink-2)',
              userSelect: 'text',
              display: 'grid',
              gap: 9,
            }}
          >
            {changes
              ? changes
                  .split(/\r?\n/)
                  .filter(Boolean)
                  .map((line, index) => {
                    if (/^#{1,6} /.test(line))
                      return (
                        <strong
                          key={index}
                          style={{ color: 'var(--ink)', marginTop: index ? 10 : 0 }}
                        >
                          {line.replace(/^#+ /, '')}
                        </strong>
                      )
                    return (
                      <div key={index} style={{ display: 'flex', gap: 10 }}>
                        {/^[*-] /.test(line) && <span style={{ color: 'var(--accent)' }}>•</span>}
                        {line.replace(/^[*-] /, '')}
                      </div>
                    )
                  })
              : t.appUpdateStatus.noNotes}
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              padding: 18,
              borderTop: '1px solid var(--line)',
            }}
          >
            <Button
              variant="ghost"
              onClick={onSkip}
              style={{ marginRight: 'auto', whiteSpace: 'normal', height: 'auto', minHeight: 34 }}
            >
              {t.appUpdateStatus.skip}
            </Button>
            <Dialog.Close asChild>
              <Button>{t.titleBar.later}</Button>
            </Dialog.Close>
            <Button variant="primary" disabled={disabled} onClick={onUpdate}>
              {t.titleBar.update}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
