// «الموارد البشرية والرواتب» (docs/HR.md): shared types, formatting and small pieces of the HR pages.
import { useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, can, type Me } from '../api'
import { Badge, Button, Field, Input, Modal, Textarea } from '../ds'
import './hr.css'

export type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'neutral'
export const sar = (n?: number | null) => n == null ? '—' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const num = (n?: number | null, d = 1) => n == null ? '—' : (Math.round(n * 10 ** d) / 10 ** d).toLocaleString('en-US')
export const ksaToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10)
export const hm = (min?: number | null) => !min ? '—' : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

/** Who sees what in the HR pages (the server enforces the same rules: Hr/HrSupport.cs «HrAccess»). */
export function hrCan(me?: Me) {
  return {
    view: can(me, 'Hr'), edit: can(me, 'Hr', 'Edit'),
    pay: can(me, 'Payroll'), prepare: can(me, 'Payroll', 'Edit'),
    review: can(me, 'Payroll') && can(me, 'PayrollApprove'), approve: can(me, 'Payroll') && can(me, 'PayrollApprove', 'Edit'),
    payOut: can(me, 'Payroll') && can(me, 'PayrollPay', 'Edit'),
    admin: me?.role === 'Admin',
  }
}

export interface Opt { id: string; name: string; empNo?: string }
export interface HrMeta {
  departments: { id: string; name: string; code?: string; parentId?: string; isActive: boolean }[]
  positions: { id: string; title: string; departmentId?: string; isActive: boolean }[]
  shifts: { id: string; name: string; isDefault: boolean }[]
  leaveTypes: { id: string; code: string; name: string; paid: boolean; days?: number; perOccurrence: boolean; needsDocument: boolean }[]
  employees: { id: string; name: string; empNo: string; status: string; driverId?: string; userId?: string }[]
  drivers: { id: string; name: string; empNo?: string; linked: boolean }[]
  users: { id: string; displayName: string; username: string; driverId?: string; linked: boolean }[]
  projects: { id: string; no: string; title: string }[]
  custodyEmployees: { id: string; name: string; empNo?: string }[]
  nextEmpNo?: string
}
export const useHrMeta = (enabled = true) => useQuery({ queryKey: ['hr-meta'], queryFn: () => api<HrMeta>('/api/hr/meta'), enabled, staleTime: 30_000 })

export const EMP_STATUS: Record<string, [string, Tone]> = { Active: ['على رأس العمل', 'ok'], Suspended: ['موقوف', 'warn'], Terminated: ['انتهت خدمته', 'muted'] }
export const LEAVE_STATUS: Record<string, Tone> = { Pending: 'warn', Approved: 'ok', Rejected: 'crit', Cancelled: 'muted' }
export const RUN_TONE: Record<string, Tone> = { draft: 'neutral', reviewed: 'info', approved: 'warn', locked: 'info', paid: 'ok' }
export const DOC_TONE: Record<string, Tone> = { expired: 'crit', soon: 'warn', valid: 'ok', none: 'muted' }
export const DAY_TONE: Record<string, Tone> = { present: 'ok', late: 'warn', absent: 'crit', leave: 'info', off: 'muted' }

export function EmployeeSelect({ value, onChange, name = 'employeeId', required, all, label = 'الموظف' }: { value?: string; onChange?: (v: string) => void; name?: string; required?: boolean; all?: boolean; label?: string }) {
  const meta = useHrMeta()
  const list = (meta.data?.employees ?? []).filter(e => all || e.status !== 'Terminated')
  return <Field label={label} required={required}>
    <select name={name} value={value} onChange={e => onChange?.(e.target.value)} required={required} aria-label={label}>
      <option value="">{required ? 'اختر الموظف' : 'كل الموظفين'}</option>
      {list.map(e => <option key={e.id} value={e.id}>{e.empNo} — {e.name}</option>)}
    </select>
  </Field>
}

/** A modal asking for a note (rejection, reopening…), required or not. */
export function NoteModal({ open, title, label, confirm, required, busy, danger, onClose, onSubmit, children }: {
  open: boolean; title: string; label: string; confirm: string; required?: boolean; busy?: boolean; danger?: boolean; onClose: () => void; onSubmit: (note: string) => void; children?: ReactNode
}) {
  const [note, setNote] = useState('')
  return <Modal open={open} onClose={onClose} title={title} actions={<>
    <Button variant="quiet" onClick={onClose}>إلغاء</Button>
    <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={required && note.trim().length < 3} onClick={() => onSubmit(note.trim())} data-act="note-confirm">{confirm}</Button>
  </>}>
    {children}
    <Field label={label} required={required}><Textarea rows={3} value={note} onChange={e => setNote(e.target.value)} maxLength={500} aria-label={label} /></Field>
  </Modal>
}

export const Money = ({ v, strong }: { v?: number | null; strong?: boolean }) => strong ? <b className="num">{sar(v)}</b> : <span className="num">{sar(v)}</span>
export const StateBadge = ({ tone, children, status }: { tone: Tone; children: ReactNode; status?: string }) => <Badge tone={tone} dot data-status={status}>{children}</Badge>

/** Reads a form into an object: empty → undefined, number inputs → numbers, checkboxes → booleans. */
export function formData(f: HTMLFormElement): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  for (const el of Array.from(f.elements) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]) {
    if (!el.name) continue
    if (el instanceof HTMLInputElement && el.type === 'checkbox') { o[el.name] = el.checked; continue }
    const v = el.value.trim()
    if (v === '') { o[el.name] = undefined; continue }
    o[el.name] = el instanceof HTMLInputElement && el.type === 'number' ? Number(v) : v
  }
  return o
}

export const Num = (p: InputHTMLAttributes<HTMLInputElement>) => <Input type="number" inputMode="decimal" step="0.01" min={0} {...p} />
