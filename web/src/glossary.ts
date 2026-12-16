// One wording for the two quantity comparisons, used by the dashboard, the reports and the lists.
// The same text is written into every Excel file (sheet «تعريفات», backend/src/FuelUp.Api/ReportGlossary.cs).

export const TERMS = {
  loaded: 'المحمّل',
  delivered: 'المسلّم (عداد)',
  receipt: 'السند',
  loadedVsDelivered: 'فرق المسلّم عن المحمّل',
  meterVsReceipt: 'فرق العداد عن السند',
  loadedNotDelivered: 'محمّل لم يُفرَّغ بعد',
} as const

export const DEF = {
  loadedVsDeliveredTitle: 'المحمّل مقابل المسلّم',
  loadedVsDelivered:
    '«المحمّل» هو الكمية المعبّأة في الشاحنة عند محطة أو موقع التحميل (سند التحميل)، و«المسلّم» هو ما احتسبه عداد الشاحنة عند التفريغ لدى العميل (قراءة بعد − قراءة قبل)، أو كمية سند الاستلام إذا لم يكن للشاحنة عداد. ' +
    'فرق المسلّم عن المحمّل = المسلّم − المحمّل؛ السالب يعني أن العميل استلم أقل مما حُمّل (والمرتجع والمتبقي في الخزان جزء منه)، والموجب يعني تسليم أكثر من المحمّل. ' +
    'تُعلَّم العملية «تحتاج مراجعة» بعد انتهاء التفريغ إذا تجاوز هذا الفرق، أو الكمية غير الموثقة كمرتجع أو متبقٍ، أو فرق العداد عن السند حدَّ التنبيه.' +
    ' مجموع الفرق في التقرير ولوحة المعلومات يشمل العمليات التي فُرّغت فقط؛ «محمّل لم يُفرَّغ بعد» هو مجموع المحمّل في العمليات التي لم يُسجَّل لها تسليم بعد، لذلك: المحمّل − المسلّم − محمّل لم يُفرَّغ بعد = −(فرق المسلّم عن المحمّل).',
  meterVsReceiptTitle: 'قراءة العداد مقابل السند',
  meterVsReceipt:
    '«قراءة العداد» هي الكمية التي سجّلها العداد السري في الشاحنة عند العميل، و«السند» هو الكمية التي اعتمدها العميل في سند الاستلام. ' +
    'فرق قراءة العداد عن السند = قراءة العداد − السند؛ الموجب يعني أن العميل اعتمد أقل مما سجّله العداد.',
}

/** Today and the first day of this month as KSA calendar days (yyyy-mm-dd), whatever the browser's time zone. */
export const ksaToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
export const ksaMonthStart = () => ksaToday().slice(0, 8) + '01'
