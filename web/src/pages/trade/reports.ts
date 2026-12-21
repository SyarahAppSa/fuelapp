// Report lists of the trade modules, shared by each module's report page and the screen registry (web/src/screens.ts).
import type { ReportDef } from './kit'

export const CRM_REPORTS: ReportDef[] = [
  { name: 'pipeline', title: 'خط المبيعات', text: 'الفرص المفتوحة حسب المرحلة والمسؤول بالقيمة والقيمة المرجحة بالاحتمال.' },
  { name: 'conversion', title: 'التحويل', text: 'من عميل محتمل إلى مؤهل إلى فرصة إلى فوز، ونسب التحويل حسب المصدر.', period: true },
  { name: 'activities', title: 'الأنشطة حسب المستخدم', text: 'الاتصالات والزيارات والاجتماعات المنجزة والمتأخرة لكل مستخدم.', period: true },
  { name: 'lost', title: 'أسباب الخسارة', text: 'الفرص الخاسرة والعملاء غير المؤهلين حسب السبب.', period: true },
  { name: 'segments', title: 'تقسيم العملاء', text: 'العملاء حسب التصنيف والدرجة والقطاع والمنطقة والمصدر.' },
  { name: 'sla', title: 'الشكاوى والالتزام بـ SLA', text: 'الشكاوى حسب الأولوية والنوع، والمتجاوز لمدة الحل.', period: true },
]

export const CUSTOMS_REPORTS: ReportDef[] = [
  { name: 'profit', title: 'ربحية المعاملات (تفصيلي)', text: 'إيراد الخدمات وتكلفة الوكلاء والربح لكل معاملة، والمصروفات على حساب العميل المستردة وغير المستردة.', period: true },
  { name: 'profit-total', title: 'ربحية المعاملات (إجمالي)', text: 'الإجمالي حسب العميل والشهر.', period: true },
  { name: 'uninvoiced', title: 'المعاملات غير المفوترة', text: 'بنود إيراد ومصروفات مفتوحة لم تدخل فاتورة.' },
  { name: 'outstanding', title: 'الفواتير غير المحصلة', text: 'فواتير التخليص الصادرة بمتبقٍ وأيام التأخير.' },
  { name: 'status', title: 'المعاملات حسب الحالة وتاريخ الوصول', text: 'عدد المعاملات في كل مرحلة وحسب تاريخ الوصول.', period: true },
  { name: 'bl', title: 'تقرير البوالص', text: 'البوالص ونوعها والحاويات والميناء والوكيل والمرحلة.', period: true },
]

export const SHIPPING_REPORTS: ReportDef[] = [
  { name: 'status', title: 'الشحنات حسب الحالة', text: 'العدد وTEU حسب الحالة ونوع الشحن.', period: true },
  { name: 'customer', title: 'الشحنات حسب العميل', text: 'الشحنات وTEU والإيراد والتكلفة والربح لكل عميل.', period: true },
  { name: 'lane', title: 'الشحنات حسب المسار', text: 'من ميناء إلى ميناء: العدد والربحية.', period: true },
  { name: 'profit', title: 'ربحية الشحنات', text: 'إيراد البيع وتكلفة الشراء والربح لكل شحنة، وغير المفوتر.', period: true },
]

export const YARDS_REPORTS: ReportDef[] = [
  { name: 'occupancy', title: 'إشغال الساحات', text: 'السعة والمشغول والمتاح لكل منطقة الآن.' },
  { name: 'dwell', title: 'مدة البقاء', text: 'أيام بقاء كل حاوية أو دفعة، والمتوسط لكل عميل وفترات المدة.', period: true },
  { name: 'revenue', title: 'إيراد التخزين', text: 'فواتير التخزين الصادرة حسب الشهر والعميل والخدمة.', period: true },
  { name: 'inventory', title: 'مخزون العملاء', text: 'ما في الساحة الآن لكل عميل حسب الوحدة، والتخزين غير المفوتر.' },
]
