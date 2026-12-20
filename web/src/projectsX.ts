// Shared by the office pages (Projects) and the contractor / consultant portal.
import type { XField, XSheet } from './ds'

// «تنزيل Excel» / «طباعة»: the columns of the certificate and change-order lists and records (paths into the API's answers)
export const CERT_X: XField[] = [
  { path: 'no', label: 'المستخلص' }, { path: 'contractNo', label: 'العقد' }, { path: 'contractTitle', label: 'عنوان العقد' }, { path: 'customer', label: 'العميل' },
  { path: 'periodFrom', label: 'من', type: 'date' }, { path: 'periodTo', label: 'إلى', type: 'date' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'reviewerName', label: 'المراجع' },
  { path: 'reviewerOrg', label: 'جهة المراجعة' }, { path: 'lines', label: 'البنود', type: 'int', sum: true }, { path: 'approvedLines', label: 'بنود معتمدة', type: 'int', sum: true },
  { path: 'returnedLines', label: 'بنود مُعادة', type: 'int', sum: true }, { path: 'totals.claimed', label: 'المطالب به', type: 'money', sum: true },
  { path: 'totals.approved', label: 'المعتمد', type: 'money', sum: true }, { path: 'totals.pending', label: 'المعلّق', type: 'money', sum: true },
  { path: 'totals.changeOrders', label: 'أوامر التغيير', type: 'money', sum: true }, { path: 'invoice.no', label: 'الفاتورة' }, { path: 'invoice.statusLabel', label: 'حالة الفاتورة' },
  { path: 'invoice.total', label: 'إجمالي الفاتورة', type: 'money', sum: true }, { path: 'createdAt', label: 'أُنشئ', type: 'date' }, { path: 'submittedAt', label: 'أُرسل', type: 'date' },
]
export const CERT_FIELDS: XField[] = [...CERT_X.map(c => ({ ...c, path: `certificate.${c.path}`, sum: undefined })), { path: 'submittedBy', label: 'أرسله' }]
export const CERT_SHEETS: XSheet[] = [
  { name: 'البنود', rows: 'groups[].lines[]', columns: [{ path: 'lineNo', label: '#', type: 'int' }, { path: 'ref', label: 'التنفيذ' }, { path: 'kind', label: 'النوع', map: { Trip: 'رحلة', ChangeOrder: 'أمر تغيير', Progress: 'مطالبة إنجاز' } },
    { path: 'workDate', label: 'التاريخ', type: 'date' }, { path: 'description', label: 'الوصف' }, { path: 'qty', label: 'الكمية', type: 'number', sum: true }, { path: 'unitPrice', label: 'سعر الوحدة', type: 'money' },
    { path: 'amount', label: 'المبلغ', type: 'money', sum: true }, { path: 'statusLabel', label: 'الحالة' }, { path: 'approvedQty', label: 'الكمية المعتمدة', type: 'number', sum: true },
    { path: 'approvedAmount', label: 'المعتمد', type: 'money', sum: true }, { path: 'returnReason', label: 'سبب الإرجاع / ملاحظة' }, { path: 'correction', label: 'الاستكمال' }, { path: 'decidedBy', label: 'قرّره' }] },
  { name: 'السجل', rows: 'trail', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'action', label: 'الإجراء' }, { path: 'line', label: 'البند' }, { path: 'qty', label: 'الكمية', type: 'number' },
    { path: 'amount', label: 'المبلغ', type: 'money' }, { path: 'by', label: 'بواسطة' }, { path: 'onBehalfOf', label: 'عن' }, { path: 'note', label: 'ملاحظة' }] },
]
export const CO_X: XField[] = [
  { path: 'no', label: 'أمر التغيير' }, { path: 'kindLabel', label: 'النوع' }, { path: 'title', label: 'العنوان' }, { path: 'contractNo', label: 'العقد' }, { path: 'item', label: 'البند' },
  { path: 'orderNo', label: 'الطلب' }, { path: 'tripNo', label: 'الرحلة' }, { path: 'originalValue', label: 'الأصل' }, { path: 'newValue', label: 'المعدّل' },
  { path: 'priceImpact', label: 'أثر السعر', type: 'money', sum: true }, { path: 'scheduleDays', label: 'أثر الموعد (يوم)', type: 'int' }, { path: 'newDate', label: 'الموعد الجديد', type: 'date' },
  { path: 'reason', label: 'السبب' }, { path: 'statusLabel', label: 'الحالة' }, { path: 'certificate.no', label: 'المستخلص' }, { path: 'createdAt', label: 'أُنشئ', type: 'datetime' },
  { path: 'createdBy', label: 'أنشأه' }, { path: 'decidedAt', label: 'قُرّر', type: 'datetime' }, { path: 'decidedBy', label: 'قرّره' }, { path: 'decisionNote', label: 'ملاحظة القرار' }, { path: 'effectNote', label: 'الأثر على التشغيل' },
]
export const CO_FIELDS: XField[] = CO_X.map(c => ({ ...c, path: `changeOrder.${c.path}`, sum: undefined }))
export const CO_SHEETS: XSheet[] = [
  { name: 'المرفقات', rows: 'files', columns: [{ path: 'fileName', label: 'الملف' }, { path: 'kind', label: 'النوع' }, { path: 'size', label: 'الحجم (بايت)', type: 'int' }, { path: 'uploadedAt', label: 'رُفع', type: 'datetime' }, { path: 'by', label: 'بواسطة' }] },
  { name: 'السجل', rows: 'history', columns: [{ path: 'at', label: 'الوقت', type: 'datetime' }, { path: 'action', label: 'الإجراء' }, { path: 'detail', label: 'التفاصيل' }, { path: 'by', label: 'بواسطة' }] },
]
export const CERT_STATUS: Record<string, string> = { Draft: 'مسودة', Submitted: 'قيد المراجعة', Returned: 'مُعاد للاستكمال', PartiallyApproved: 'معتمد جزئيًا', Approved: 'معتمد' }
export const CO_STATUS: Record<string, string> = { Draft: 'مسودة', Submitted: 'بانتظار الاعتماد', Approved: 'معتمد', Rejected: 'مرفوض' }

