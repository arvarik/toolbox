import { useEffect, useMemo, useRef } from 'react'
import { CheckCircle, AlertCircle, Info } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import useAppStore from '../../stores/appStore'
import type { ToastType } from '../../stores/appStore'
import { ToastStack, type ToastMessage } from '../ui/Controls'

const icons: Record<ToastType, LucideIcon> = {
  success: CheckCircle,
  error: AlertCircle,
  warning: AlertCircle,
  info: Info,
}

const iconColorByType: Record<ToastType, string> = {
  success: 'var(--color-ok)',
  error: 'var(--color-err)',
  warning: 'var(--color-brand)',
  info: 'var(--color-ink-muted)',
}

const TOAST_AUTO_DISMISS_MS = 4000

export default function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts)
  const removeToast = useAppStore((s) => s.removeToast)
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  useEffect(() => {
    const activeIds = new Set(toasts.map((t) => t.id))

    for (const [id, timer] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(timer)
        timersRef.current.delete(id)
      }
    }

    for (const t of toasts) {
      if (!timersRef.current.has(t.id)) {
        const timer = setTimeout(() => {
          timersRef.current.delete(t.id)
          removeToast(t.id)
        }, TOAST_AUTO_DISMISS_MS)
        timersRef.current.set(t.id, timer)
      }
    }
  }, [toasts, removeToast])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer)
      }
      timers.clear()
    }
  }, [])

  const stackItems = useMemo<ToastMessage[]>(
    () =>
      toasts.map((t) => {
        const type: ToastType = t.type ?? 'info'
        const Icon = icons[type]
        return {
          id: t.id,
          title: t.message,
          icon: <Icon size={15} style={{ color: iconColorByType[type] }} />,
          action: t.action,
        }
      }),
    [toasts],
  )

  return <ToastStack toasts={stackItems} onDismiss={removeToast} />
}
