// One place that maps every status the server returns to a tone (colour) and, where the server sends no label, an Arabic label.
// StatusChip uses it; pages may use `toneOf` for row highlights.
export type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'solid-crit'

export const STATUS: Record<string, Record<string, { tone: Tone; label: string }>> = {
  trip: {
    WaitingLoad: { tone: 'neutral', label: 'بانتظار التحميل' }, Loaded: { tone: 'info', label: 'تم التحميل' }, EnRoute: { tone: 'info', label: 'في الطريق' },
    Arrived: { tone: 'info', label: 'وصل' }, Unloading: { tone: 'info', label: 'جارٍ التفريغ' }, AwaitingApproval: { tone: 'warn', label: 'بانتظار الاعتماد' },
    Approved: { tone: 'ok', label: 'معتمد' }, UnderReview: { tone: 'crit', label: 'تحت المراجعة' }, Cancelled: { tone: 'muted', label: 'ملغى' },
  },
  order: {
    New: { tone: 'neutral', label: 'جديد' }, Planned: { tone: 'info', label: 'مخطط' }, InProgress: { tone: 'info', label: 'قيد التنفيذ' },
    Delivered: { tone: 'ok', label: 'تم التسليم' }, Closed: { tone: 'brand', label: 'مغلق' }, Cancelled: { tone: 'muted', label: 'ملغى' },
  },
  fill: {
    Draft: { tone: 'neutral', label: 'قيد التوثيق' }, Submitted: { tone: 'warn', label: 'مُرسل' }, NeedsReview: { tone: 'crit', label: 'بحاجة إلى مراجعة' },
    Returned: { tone: 'muted', label: 'أُعيد للسائق' }, Approved: { tone: 'ok', label: 'معتمد' },
  },
  phase: {
    running: { tone: 'info', label: 'رحلة جارية' }, upcoming: { tone: 'neutral', label: 'حجز قادم' }, awaiting: { tone: 'warn', label: 'بانتظار الاعتماد' },
    stale: { tone: 'crit', label: 'قديمة تحتاج إغلاقًا' }, closed: { tone: 'ok', label: 'مغلقة' },
  },
  severity: {
    high: { tone: 'crit', label: 'عاجل' }, medium: { tone: 'warn', label: 'مهم' }, low: { tone: 'muted', label: 'عادي' },
    critical: { tone: 'solid-crit', label: 'حرج' }, warning: { tone: 'warn', label: 'تنبيه' }, info: { tone: 'info', label: 'معلومة' },
  },
  doc: {
    valid: { tone: 'ok', label: 'سارية' }, soon: { tone: 'warn', label: 'قريبة من الانتهاء' }, expired: { tone: 'crit', label: 'منتهية' }, nodate: { tone: 'neutral', label: 'بلا تاريخ' },
  },
  priority: { Scheduled: { tone: 'neutral', label: 'مجدول' }, Urgent: { tone: 'crit', label: 'عاجل' } },
}
export type StatusKind = keyof typeof STATUS
export const toneOf = (kind: StatusKind, value: string): Tone => STATUS[kind]?.[value]?.tone ?? 'neutral'
