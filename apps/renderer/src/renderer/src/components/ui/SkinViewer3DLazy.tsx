import { lazy, Suspense } from 'react'
import { useT } from '@/i18n'

// Three.js (~1 MB) only loads when this component is first rendered.
// Import this instead of SkinViewer3D everywhere to keep startup RAM low.
const SkinViewer3D = lazy(() => import('./SkinViewer3D'))

interface Props {
  skinUrl: string | null
  width?: number
  height?: number
  walk?: boolean
  rotate?: boolean
}

export function SkinViewer3DLazy(props: Props) {
  const t = useT()
  return (
    <Suspense
      fallback={
        <div
          style={{
            width: props.width ?? 180,
            height: props.height ?? 280,
            background: 'var(--surface-2)',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--ink-4)',
            fontSize: 11,
          }}
        >
          {t.home.loading}
        </div>
      }
    >
      <SkinViewer3D {...props} />
    </Suspense>
  )
}
