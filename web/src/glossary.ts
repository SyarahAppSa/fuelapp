// One wording for the two quantity comparisons, used by the dashboard, the reports and the lists.
// The same text is written into every Excel file (sheet «تعريفات», backend/src/FuelUp.Api/ReportGlossary.cs).

export const TERMS = {
  loaded: 'المحمّل',
  delivered: 'المسلّم (عداد)',
  receipt: 'السند',
  loadedVsDelivered: 'فرق المحمّل عن المسلّم',
  meterVsReceipt: 'فرق العداد عن السند',
} as const

export const DEF = {
  loadedVsDeliveredTitle: 'المحمّل مقابل المسلّم',
  loadedVsDelivered:
    '«المحمّل» هو الكمية المعبّأة في الشاحنة عند محطة أو موقع التحميل (سند التحميل)، و«المسلّم» هو ما احتسبه عداد الشاحنة عند التفريغ لدى العميل (قراءة بعد − قراءة قبل). ' +
    'فرق المحمّل عن المسلّم = المحمّل − المسلّم − المرتجع − المتبقي في الخزان؛ الموجب يعني كمية لم تُسلَّم ولم تُوثَّق، والسالب يعني تسليم أكثر من المحمّل.',
  meterVsReceiptTitle: 'قراءة العداد مقابل السند',
  meterVsReceipt:
    '«قراءة العداد» هي الكمية التي سجّلها العداد السري في الشاحنة عند العميل، و«السند» هو الكمية التي اعتمدها العميل في سند الاستلام. ' +
    'فرق قراءة العداد عن السند = قراءة العداد − السند؛ الموجب يعني أن العميل اعتمد أقل مما سجّله العداد.',
  // fill reports and orders show the difference the other way round (delivered − loaded); the label says so
  deliveredMinusLoaded: 'الفرق هنا = المسلّم حسب العداد − المحمّل (دون المرتجع والمتبقي)؛ السالب يعني أن المسلّم أقل من المحمّل.',
}

/** Today and the first day of this month as KSA calendar days (yyyy-mm-dd), whatever the browser's time zone. */
export const ksaToday = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)
export const ksaMonthStart = () => ksaToday().slice(0, 8) + '01'
