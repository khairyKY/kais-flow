import { useState, useMemo } from 'react'
import { Collapse } from '../../components/Collapse'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useDeletedItems, restoreItem, deleteItemForever, TRASH_TABLE, type DeletedItem } from './api'
import { flushOutbox } from '../../lib/outbox'
import { useToastStore } from '../../lib/toastStore'
import { toastAction } from '../../lib/undo'
import { animateRowRemoval, useMotionEnabled, useWasLoading, staggerDelay } from '../../lib/motion'
import { useAppZone } from '../../lib/appZone'
import { useIsMobile } from '../../components/BottomSheet'
import { ActionSheet } from '../../components/ActionSheet'
import { ContextMenu } from '../../components/ContextMenu'
import { Icon } from '../../components/Icon'
import { Skeleton, ErrorCard } from '../../components/States'
import '../projects/xfx.css'

export function TrashPage() {
  const isMobile = useIsMobile()
  const motion = useMotionEnabled()
  const zone = useAppZone()
  const queryClient = useQueryClient()
  const deletedQ = useDeletedItems()
  const listFade = useWasLoading(deletedQ.isPending) ? 'kf-fade' : undefined // T15: rows after the skeleton fade in
  const { data: deletedItems = [] } = deletedQ
  const [showGlobalConfirm, setShowGlobalConfirm] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  // A row's menu (ProjectsPage pattern): ⋯ on a phone → ActionSheet, right-click on a computer → ContextMenu.
  const [menu, setMenu] = useState<{ item: DeletedItem; x: number; y: number } | null>(null)
  const pushToast = useToastStore((s) => s.push)

  const navigate = useNavigate()

  const baseKey = (type: DeletedItem['type']) => TRASH_TABLE[type]

  // Punch 9 (Trash slice): a restore that only says where it went makes you go find it.
  const DESTINATION: Record<DeletedItem['type'], { label: string; to: string }> = {
    Task: { label: 'Tasks', to: '/tasks' },
    Inbox: { label: 'Inbox', to: '/inbox' },
    Event: { label: 'Calendar', to: '/calendar' },
    Journal: { label: 'Journal', to: '/journal' },
    Project: { label: 'Projects', to: '/projects' },
    Area: { label: 'Projects', to: '/projects' },
    Domain: { label: 'Settings', to: '/settings/organize' },
  }

  // writeRow only patches the base-table cache, never ['deleted_items'] — remove optimistically
  // here so the row leaves the trash list immediately instead of racing the outbox flush.
  const dropFromTrashCache = (ids: Set<string>) => {
    queryClient.setQueryData<DeletedItem[]>(['deleted_items'], (old) => old?.filter((i) => !ids.has(i.id)))
  }

  // Truth reconvergence: outbox exposes no per-write promise (writeRow is fire-and-forget), but
  // flushOutbox() is awaitable and its peek is serialized behind the just-queued entry.
  // ponytail: its `flushing` guard can early-return if another flush is mid-flight, so pad with a
  // short delay before invalidating; the 30s interval flush is the backstop either way.
  const invalidateAfterFlush = (keys: string[]) => {
    void flushOutbox().finally(() => {
      setTimeout(() => {
        for (const key of keys) void queryClient.invalidateQueries({ queryKey: [key] })
      }, 800)
    })
  }

  // Motion 3e (WB-1) — both single-row exits slide + collapse before the cache drop, so the
  // list heals. handleEmptyEverything is deliberately left instant: animating every row at
  // once is noise, not breathing.
  const breatheOut = (item: DeletedItem, mutate: () => void) =>
    animateRowRemoval(document.getElementById(`trash-${item.id}`), mutate)

  const handleRestore = (item: DeletedItem) => {
    const dest = DESTINATION[item.type]
    breatheOut(item, () => {
      dropFromTrashCache(new Set([item.id]))
      restoreItem(item)
      toastAction(`Restored to ${dest.label}`, 'Jump there →', () => navigate(dest.to))
      invalidateAfterFlush(['deleted_items', baseKey(item.type)])
    })
  }

  const handleDeleteForever = (item: DeletedItem) => {
    setConfirmDeleteId(null)
    breatheOut(item, () => {
      dropFromTrashCache(new Set([item.id]))
      deleteItemForever(item)
      pushToast({ message: 'Gone forever' })
      invalidateAfterFlush(['deleted_items'])
    })
  }

  const handleEmptyEverything = () => {
    const items = deletedItems
    dropFromTrashCache(new Set(items.map((i) => i.id)))
    for (const item of items) deleteItemForever(item)
    setShowGlobalConfirm(false)
    pushToast({ message: `Trash emptied — ${items.length} item${items.length === 1 ? '' : 's'} composted` })
    invalidateAfterFlush(['deleted_items'])
  }

  const getDeletionMeta = (deletedAtStr: string) => {
    const deletedAt = new Date(deletedAtStr)
    const now = new Date()
    const diffMs = now.getTime() - deletedAt.getTime()
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    if (diffHours < 24) {
      if (diffHours === 0) return `deleted ${Math.max(1, Math.floor(diffMs / (1000 * 60)))}m ago`
      return `deleted ${diffHours}h ago`
    }
    // The user's zone, not the device's — the weekday / date it was deleted on their clock.
    if (diffDays < 7) return `deleted ${deletedAt.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone })}`
    const dayLabel = deletedAt.toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: zone })
    const daysLeft = 30 - diffDays // ponytail: the 0032 compost cron removes it at 03:30 UTC once this hits 0
    return `deleted ${dayLabel} \u00b7 ${daysLeft > 0 ? `composts in ${daysLeft}d` : 'composts tonight'}`
  }

  const ageGroupedItems = useMemo(() => {
    const today: DeletedItem[] = []; const thisWeek: DeletedItem[] = []; const older: DeletedItem[] = []
    const now = Date.now(); const oneDay = 86400000; const oneWeek = 7 * oneDay
    for (const item of deletedItems) {
      const diff = now - new Date(item.deleted_at).getTime()
      if (diff < oneDay) today.push(item)
      else if (diff < oneWeek) thisWeek.push(item)
      else older.push(item)
    }
    return { today, thisWeek, older }
  }, [deletedItems])

  const hasItems = deletedItems.length > 0

  // Delete forever opens the row's confirm (the one confirm the app keeps) — the menu never deletes directly.
  const menuActions = (item: DeletedItem): { label: string; icon: 'undo' | 'delete'; danger?: boolean; run: () => void }[] => [
    { label: 'Restore', icon: 'undo', run: () => handleRestore(item) },
    { label: 'Delete forever', icon: 'delete', danger: true, run: () => setConfirmDeleteId(item.id) },
  ]
  const menuLayer = menu && (isMobile ? (
    <ActionSheet
      title={menu.item.title}
      meta={menu.item.type}
      onClose={() => setMenu(null)}
      items={menuActions(menu.item).map((a) => ({ label: a.label, icon: <Icon name={a.icon} />, destructive: a.danger, onSelect: a.run }))}
    />
  ) : (
    <ContextMenu
      position={{ x: menu.x, y: menu.y }}
      onClose={() => setMenu(null)}
      items={menuActions(menu.item).map((a) => ({ label: a.label, icon: <Icon name={a.icon} size={16} />, danger: a.danger, onClick: a.run }))}
    />
  ))

  const styles = `
    .tbadge { font-family:var(--font-mono); font-size: var(--fs-meta); letter-spacing: var(--ls-meta); padding:3px 7px; border-radius:var(--radius-pill); background:color-mix(in oklch, var(--ink-body) 7%, transparent); color:var(--ink-faint); flex:none; width:58px; text-align:center; }
    .trow { display:flex; align-items:center; gap:13px; padding:12px 2px; border-bottom:1px solid var(--line-dashed); }
    .aghd { position:relative; display:flex; align-items:center; gap:12px; margin:26px 0 4px; padding:6px 10px; border-radius:var(--radius-input); overflow:hidden; }
    .aghd span.t { font-size: var(--fs-section); font-weight: var(--fw-semibold); color:var(--ink-body); white-space:nowrap; position:relative; }
    .leafbg { position:absolute; width:16px; height:10px; border-radius:80% 20% 70% 30%; opacity:0.16; }
  `

  const renderGroupList = (items: DeletedItem[]) => items.map((item, i) => {
    const isConfirming = confirmDeleteId === item.id
    return (
      <div key={item.id} id={`trash-${item.id}`} className={motion ? 'kf-stagger-item' : undefined} style={{ display: 'flex', flexDirection: 'column', ...(motion ? staggerDelay(i) : {}) }}>
        <div
          className="trow"
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ item, x: e.clientX, y: e.clientY })
          }}
        >
          <span className="tbadge">{item.type}</span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: 'var(--ink-faint)', textDecoration: 'line-through', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{getDeletionMeta(item.deleted_at)}</span>
          {isMobile ? (
            <button
              type="button"
              className="pj-more kf-hit"
              aria-label={`More for ${item.title}`}
              aria-haspopup="menu"
              style={{ opacity: 1 }}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setMenu({ item, x: r.left, y: r.bottom })
              }}
            >
              <Icon name="dots" size={20} />
            </button>
          ) : (
            <>
              <span onClick={() => handleRestore(item)} style={{ fontSize: 12.5, color: 'var(--ink-body)', textDecoration: 'underline', cursor: 'pointer' }}>Restore</span>
              <span onClick={() => setConfirmDeleteId(isConfirming ? null : item.id)} style={{ fontSize: 12, color: 'var(--ink-faint)', cursor: 'pointer' }}>Delete forever</span>
            </>
          )}
        </div>
        {/* T8: the inline confirm folds out under its row (components/Collapse). */}
        <Collapse open={isConfirming}>
          <div style={{ margin: '8px 0 0 71px', background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--shadow-panel)', padding: '11px 15px', display: 'flex', alignItems: 'center', gap: 14, maxWidth: 440 }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-body)' }}>Gone for good — compost now?</span>
            <span style={{ flex: 1 }}></span>
            <span onClick={() => setConfirmDeleteId(null)} style={{ fontSize: 12, color: 'var(--ink-faint)', cursor: 'pointer' }}>Cancel</span>
            <button onClick={() => handleDeleteForever(item)} style={{ border: 'none', background: 'var(--acc-terra)', color: 'var(--text-on-accent)', fontFamily: 'inherit', fontSize: 12, /* ds-ok: size as it was */ padding: '6px 13px', borderRadius: 'var(--radius-input)', cursor: 'pointer' }}>Delete forever</button>
          </div>
        </Collapse>
      </div>
    )
  })

  // T15: the last item gone, the empty state fades in (160ms) instead of swapping in.
  const renderEmptyState = () => (
    <div className="kf-fade" style={{ background: 'var(--paper-linen)', padding: '46px 40px 48px', display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1, justifyContent: 'center' }}>
      <svg width="120" height="76" viewBox="0 0 120 76">
        <ellipse cx="60" cy="62" rx="46" ry="12" fill="var(--sky-horizon,#b9a98a)" opacity="0.55"></ellipse>
        <path d="M22 60c4-14 18-24 38-24s34 10 38 24" fill="var(--sky-panel-strong,#a3937a)" opacity="0.6"></path>
        <path d="M34 52c8-8 40-10 52-2" stroke="var(--sky-horizon,#8b7a5e)" strokeWidth={1.5} fill="none" opacity={0.5}></path>
        <path d="M60 38V22" stroke="var(--acc-moss)" strokeWidth="2.5" strokeLinecap="round"></path>
        <path d="M60 25c-4-.6-6-2.6-6.6-6.6 4 0 6.2 1.8 6.6 6.6Z" fill="var(--acc-moss)"></path>
        <path d="M60 28c4-.6 6-2.6 6.6-6.6-4 0-6.2 1.8-6.6 6.6Z" fill="var(--acc-sage)"></path>
      </svg>
      <div style={{ marginTop: 20, fontSize: 'var(--fs-body)', color: 'var(--ink-muted)', textAlign: 'center', maxWidth: 360, lineHeight: '1.45' }}>The heap is empty. Deleted things rest here for 30 days before they compost.</div>
    </div>
  )

  const renderAgeGroup = (label: string, items: DeletedItem[]) => items.length > 0 ? (
    <>
      <div className="aghd">
        {label === 'Today' && (
          <>
            <span className="leafbg" style={{ left: '6%', top: 4, background: 'var(--acc-gold-warm)', transform: 'rotate(24deg)' }}></span>
            <span className="leafbg" style={{ left: '38%', top: 12, background: 'var(--acc-gold)', transform: 'rotate(-30deg)' }}></span>
            <span className="leafbg" style={{ left: '72%', top: 2, background: 'var(--acc-gold-warm)', transform: 'rotate(60deg)' }}></span>
          </>
        )}
        {label === 'This week' && (
          <>
            <span className="leafbg" style={{ left: '12%', top: 8, background: 'var(--acc-gold)', transform: 'rotate(-14deg)' }}></span>
            <span className="leafbg" style={{ left: '56%', top: 3, background: 'var(--acc-gold-warm)', transform: 'rotate(40deg)' }}></span>
          </>
        )}
        {label === 'Older' && (
          <>
            <span className="leafbg" style={{ left: '22%', top: 6, background: 'var(--acc-gold-warm)', transform: 'rotate(10deg)' }}></span>
            <span className="leafbg" style={{ left: '80%', top: 9, background: 'var(--acc-gold)', transform: 'rotate(-48deg)' }}></span>
          </>
        )}
        <span className="t">{label}</span>
      </div>
      {renderGroupList(items)}
    </>
  ) : null

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', background: 'var(--paper-linen)' }}>
      <style>{styles}</style>
      {/* polish-c (2026-09-26 audit): no in-page "Kai's Flow · Settings · Trash" strip — that was
          Trash.dc.html's mock of the shell topbar, which the real shell already draws. */}
      {/* Kai 2026-10-03: no overflow-y of its own — unbounded, it only swallowed the wheel. */}
      {/* Kai's phone review: on a phone the shell's 16px gutter is the page's. */}
      <div style={{ flex: 1, padding: isMobile ? '0 0 24px' : '28px 0 44px', display: 'flex', justifyContent: 'center', position: 'relative', zIndex: 10 }}>
        <div style={{ width: 760, maxWidth: '100%', padding: isMobile ? 0 : '0 34px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <svg width="42" height="40" viewBox="0 0 48 46"><path d="M8 30c0-4 4-9 10-10-2-4 1-9 6-9s8 5 6 9c6 1 10 6 10 10Z" fill="var(--ink-hairline)" opacity="0.5"/><path d="M4 30h40l-3 12H7L4 30Z" fill="none" stroke="var(--ink-faint)" strokeWidth="2" strokeLinejoin="round"/><path d="M24 20v-6" stroke="var(--acc-moss)" strokeWidth="2" strokeLinecap="round"/><path d="M24 15c-3-.5-4.5-2-5-5 3 0 4.7 1.3 5 5Z" fill="var(--acc-moss)"/></svg>
              <div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-meta)', color: 'var(--ink-faint)' }}>{deletedQ.data ? `${deletedItems.length} ${deletedItems.length === 1 ? 'item' : 'items'} resting` : ' '}</div>
                <h1 style={{ margin: '4px 0 0', fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: 38, lineHeight: 1, letterSpacing: '-0.015em', color: 'var(--ink-body)' }}>Trash</h1>
              </div>
            </div>
            {hasItems && <span onClick={() => setShowGlobalConfirm(true)} style={{ fontSize: 12.5, color: 'var(--acc-terra)', textDecoration: 'underline', cursor: 'pointer', paddingBottom: 5 }}>Empty trash…</span>}
          </div>
          <Collapse open={showGlobalConfirm}>
            <div style={{ marginTop: 16, marginBottom: 16, background: 'var(--paper-parchment)', border: '1px solid var(--line-card)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--shadow-panel)', padding: '13px 17px', display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ fontSize: 13.5, color: 'var(--ink-body)' }}>Empty everything? {deletedItems.length} items, no way back.</span>
              <span style={{ flex: 1 }}></span>
              <span onClick={() => setShowGlobalConfirm(false)} style={{ fontSize: 12.5, color: 'var(--ink-faint)', cursor: 'pointer' }}>Cancel</span>
              <button onClick={handleEmptyEverything} style={{ border: 'none', background: 'var(--acc-terra)', color: 'var(--text-on-accent)', fontFamily: 'inherit', fontSize: 12.5, /* ds-ok: size as it was */ padding: '8px 16px', borderRadius: 'var(--radius-input)', cursor: 'pointer' }}>Empty</button>
            </div>
          </Collapse>
          {deletedQ.isPending ? <Skeleton />
          : deletedQ.isError && !deletedQ.data ? <ErrorCard message="Couldn't load the Trash." onRetry={() => void deletedQ.refetch()} />
          : !hasItems ? renderEmptyState()
          : (
            <div className={listFade} style={{ display: 'flex', flexDirection: 'column' }}>
              {renderAgeGroup('Today', ageGroupedItems.today)}
              {renderAgeGroup('This week', ageGroupedItems.thisWeek)}
              {renderAgeGroup('Older', ageGroupedItems.older)}
              <div style={{ marginTop: 26, padding: '10px 14px', border: '1px solid var(--line-solid)', borderRadius: 'var(--radius-input)', background: 'color-mix(in oklch, var(--ink-hairline) 8%, transparent)', fontSize: 'var(--fs-caption)', color: 'var(--ink-faint)', textAlign: 'center' }}>Items compost after 30 days — gone for good, feeding nothing in particular.</div>
            </div>
          )}
        </div>
      </div>
      {menuLayer}
    </div>
  )
}
