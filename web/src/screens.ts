// «سجل الشاشات» — the ONE list of the app's screens (docs/UX.md). The side menu, the module home pages («الشاشة الرئيسية للوحدة»), the global
// screen search (Ctrl/⌘+K), favourites and «آخر الشاشات» all read it, so a screen is declared once: its id (kept in the user's favourites on the
// server), Arabic title and keywords, route, module, group on the home page (البيانات الأساسية / الإدخالات اليومية / التقارير / الإعدادات), the
// sections that open it, the company modules it needs, and its icon. Hiding a screen here is a convenience: the server checks every call again.
import {
  ArrowLeftRight, Award, BadgeCheck, BadgeDollarSign, Boxes, BookOpen, Building, Building2, CalendarClock, CalendarDays, CalendarRange, Calculator, Camera, CarFront,
  ChartColumn, ChartNoAxesCombined, ChartPie, CheckCheck, CircleDollarSign, ClipboardCheck, ClipboardList, ClipboardPen, Clock, Cog, Coins, Contact, Container,
  Database, FileChartColumn, FileCheck, FileSearch, FileSignature, FileSpreadsheet, FileText, FolderTree, Gauge, GitCompareArrows, GraduationCap, HandCoins,
  Handshake, HardHat, IdCard, Landmark, LayoutDashboard, LayoutGrid, Link2, ListChecks, ListTodo, LogIn, Package, PackageCheck, PackageMinus, PackageOpen,
  PauseCircle, PieChart, Receipt, ReceiptText, Scale, Settings2, Ship, ShieldCheck, ShoppingCart, Siren, Tags, Target, Timer, TrendingDown, Truck, Undo2,
  Upload, UserRound, UserRoundCheck, UsersRound, Users as UsersIcon, Wallet, Warehouse, Workflow, Wrench, type LucideIcon, Anchor, Megaphone, UserPlus, Activity,
  LifeBuoy, Plane, Tags as TagIcon, Flag, BookOpenCheck, History, Settings,
} from 'lucide-react'
import { can, moduleOn, type Me } from './api'
import { CRM_REPORTS, CUSTOMS_REPORTS, SHIPPING_REPORTS, YARDS_REPORTS } from './pages/trade/reports'

export type GroupKey = 'master' | 'daily' | 'reports' | 'settings'
export const GROUPS: { key: GroupKey; label: string }[] = [
  { key: 'master', label: 'البيانات الأساسية' }, { key: 'daily', label: 'الإدخالات اليومية' }, { key: 'reports', label: 'التقارير' }, { key: 'settings', label: 'الإعدادات' },
]
/** Sections of the side menu, in order (a group with one visible link shows it at the top level). */
export const NAV_GROUPS = ['يومي', 'المفضلة', 'التقارير', 'التشغيل', 'المبيعات والعقود', 'المشاريع', 'التجارة واللوجستيات', 'التوثيق والمطابقة', 'الأسطول والعهد', 'المشتريات', 'المستودعات', 'الصيانة', 'مركز الخدمة', 'المالية', 'المحاسبة', 'الموارد البشرية', 'الموارد', 'الإدارة'] as const
export type NavGroup = typeof NAV_GROUPS[number]

type Lvl = 'View' | 'Edit'
/** A section the screen needs: its name (View) or [name, level]. */
type Need = string | [string, Lvl]

export interface ModDef {
  key: string; title: string; icon: LucideIcon; subtitle: string
  /** route of the module's home page */
  home: string
  /** company modules («وحدات النظام») of which one must be on for the whole module (none = always) */
  on?: string[]
  nav: NavGroup
}

export interface ScreenDef {
  id: string; title: string; to: string; mod: string; group: GroupKey | 'home'; icon: LucideIcon
  /** one line under the title on the home page */
  text?: string
  /** extra search words (synonyms, English, old names) */
  kw?: string
  /** any of these sections opens the screen (empty = every office account) */
  need?: Need[]
  /** company modules of which one must be on (default: the module's) */
  on?: string[]
  /** a further rule (e.g. not for drivers) */
  when?: (me?: Me) => boolean
  /** the side-menu section that lists it (and its label there, when it differs) */
  nav?: NavGroup; navLabel?: string; badge?: 'disruptions' | 'inbox'
}

export const MODULES: ModDef[] = [
  { key: 'ops', title: 'التشغيل', icon: Truck, home: '/m/ops', nav: 'التشغيل', subtitle: 'طلبات العملاء والتوزيع والرحلات والمواقع، وتوثيق التعبئة ومطابقتها.' },
  { key: 'sales', title: 'المبيعات والعقود', icon: Handshake, home: '/m/sales', nav: 'المبيعات والعقود', subtitle: 'عروض الأسعار والعقود والتعرفة والناقلون.' },
  { key: 'projects', title: 'المشاريع', icon: HardHat, home: '/m/projects', on: ['projects'], nav: 'المشاريع', subtitle: 'عقود المشاريع وبنودها، المستخلصات وأوامر التغيير، التوقف ومراكز التكلفة.' },
  { key: 'fleet', title: 'الأسطول والعهد', icon: Package, home: '/m/fleet', nav: 'الأسطول والعهد', subtitle: 'الإسناد والوثائق والعدادات والعهد وقطع الغيار.' },
  { key: 'purchasing', title: 'المشتريات', icon: ShoppingCart, home: '/m/purchasing', on: ['purchasing'], nav: 'المشتريات', subtitle: 'من طلب الشراء إلى عروض الموردين وأمر الشراء والاستلام والمطابقة.' },
  { key: 'warehouses', title: 'المستودعات', icon: Warehouse, home: '/m/warehouses', on: ['warehouses'], nav: 'المستودعات', subtitle: 'الأصناف والأرصدة، الصرف والتحويل والتسويات والجرد، وتقييم المخزون.' },
  { key: 'maintenance', title: 'الصيانة', icon: Wrench, home: '/m/maintenance', on: ['maintenance'], nav: 'الصيانة', subtitle: 'الصيانة الوقائية وأوامر العمل وتكلفة الصيانة لكل مركبة.' },
  { key: 'workshop', title: 'مركز الخدمة', icon: CarFront, home: '/m/workshop', on: ['workshop'], nav: 'مركز الخدمة', subtitle: 'صيانة مركبات العملاء من الاستلام حتى التسليم والفاتورة.' },
  { key: 'finance', title: 'المالية', icon: Landmark, home: '/m/finance', nav: 'المالية', subtitle: 'الفواتير والتحصيل وأعمار الديون، ردود السائقين وفواتير الناقلين والتكاليف والربحية.' },
  { key: 'einvoicing', title: 'الفوترة الإلكترونية', icon: ShieldCheck, home: '/m/einvoicing', nav: 'المالية', subtitle: 'مستندات «فاتورة» لدى هيئة الزكاة والضريبة والجمارك: المتابعة والإعدادات.' },
  { key: 'accounting', title: 'المحاسبة', icon: Calculator, home: '/m/accounting', on: ['accounting'], nav: 'المحاسبة', subtitle: 'دليل الحسابات والقيود والسندات والبنوك والضريبة والقوائم المالية.' },
  { key: 'hr', title: 'الموارد البشرية', icon: UsersRound, home: '/m/hr', on: ['hr'], nav: 'الموارد البشرية', subtitle: 'ملفات الموظفين ووثائقهم، الهيكل، الإجازات والحضور والتدريب.' },
  { key: 'payroll', title: 'الرواتب', icon: Wallet, home: '/m/payroll', on: ['hr'], nav: 'الموارد البشرية', subtitle: 'مسير الرواتب الشهري واعتماده وصرفه، المكافآت والخصومات والسلف ونهاية الخدمة.' },
  { key: 'crm', title: 'علاقات العملاء', icon: Contact, home: '/crm', on: ['crm'], nav: 'التجارة واللوجستيات', subtitle: 'من أول تواصل إلى الفوز بالعقد وخدمة العميل بعده.' },
  { key: 'customs', title: 'التخليص الجمركي', icon: Container, home: '/customs', on: ['customs'], nav: 'التجارة واللوجستيات', subtitle: 'معاملات العملاء من استلام المستندات حتى التسليم، بإيراداتها ومصروفاتها وفواتيرها.' },
  { key: 'shipping', title: 'الشحن الدولي', icon: Ship, home: '/shipping', on: ['shipping'], nav: 'التجارة واللوجستيات', subtitle: 'الحجز والمسار والحاويات والمراحل، والبيع والشراء والربحية لكل شحنة.' },
  { key: 'yards', title: 'ساحات التخزين', icon: Warehouse, home: '/yards', on: ['yards'], nav: 'التجارة واللوجستيات', subtitle: 'الحاويات والبضائع في الساحات: الدخول والخروج والإشغال والفوترة.' },
  { key: 'admin', title: 'الإدارة', icon: Settings, home: '/m/admin', nav: 'الإدارة', subtitle: 'البيانات الأساسية والمستخدمون والصلاحيات ووحدات النظام والأمان.' },
]
export const modDef = (key: string) => MODULES.find(m => m.key === key)

const notDriver = (me?: Me) => me?.role !== 'Driver'
const purAny: Need[] = ['Purchasing', 'PurchaseRequest', 'PurchaseApprove', 'Receiving']
const whAny: Need[] = ['Warehouses', 'StockApprove', 'Receiving', 'Purchasing']
const wsR: Need[] = ['Maintenance', 'Costs']
const acct: Need[] = ['Accounting']
/** «تفعيل الوحدة» on every home page: the administrator turns modules on/off. */
const enable = (mod: string, id = mod): ScreenDef => ({ id: `${id}.enable`, title: 'تفعيل الوحدة', to: '/admin/modules', mod, group: 'settings', icon: LayoutGrid, need: [['Users', 'Edit']], on: [], kw: 'وحدات النظام تفعيل ايقاف' })
/** The module's home page, listed at the top of its menu section. */
const home = (mod: string, navLabel?: string): ScreenDef => {
  const m = modDef(mod)!
  return { id: `home.${mod}`, title: `شاشات ${m.title}`, to: m.home, mod, group: 'home', icon: LayoutGrid, nav: m.nav, navLabel, kw: `الرئيسية ${m.title} الشاشات` }
}
const tradeReports = (mod: string, base: string, need: Need[], list: { name: string; title: string; text: string }[]): ScreenDef[] =>
  list.map(r => ({ id: `${mod}.r.${r.name}`, title: r.title, text: r.text, to: `${base}/reports/${r.name}`, mod, group: 'reports' as const, icon: ChartPie, need }))

export const SCREENS: ScreenDef[] = [
  // ── عام ──
  { id: 'work', title: 'لوحة عملي', to: '/', mod: 'general', group: 'daily', icon: ListTodo, nav: 'يومي', badge: 'inbox', when: notDriver, kw: 'الرئيسية المهام ما ينتظرني صندوق inbox' },
  { id: 'bi', title: 'لوحة المؤشرات', to: '/bi', mod: 'general', group: 'reports', icon: LayoutDashboard, nav: 'التقارير', when: notDriver, kw: 'رسوم بيانية مؤشرات ذكاء الأعمال BI dashboard الإيرادات المصروفات المفضلة' },
  { id: 'attendance', title: 'الحضور والانصراف', to: '/attendance', mod: 'general', group: 'daily', icon: Clock, nav: 'الموارد', kw: 'بصمة دوام تسجيل دخول' },
  { id: 'my-custody', title: 'عهدتي', to: '/my-custody', mod: 'general', group: 'daily', icon: PackageCheck, nav: 'الأسطول والعهد', when: me => !!me?.driverId },

  // ── التشغيل ──
  home('ops'),
  { id: 'ops.disruptions', title: 'مركز معالجة التعثر', to: '/disruptions', mod: 'ops', group: 'daily', icon: Siren, need: ['Ops', 'Assign'], nav: 'التشغيل', badge: 'disruptions', kw: 'متعثرة تأخير مشكلة' },
  { id: 'ops.orders', title: 'طلبات العملاء', to: '/orders', mod: 'ops', group: 'daily', icon: ClipboardList, need: ['Ops'], nav: 'التشغيل', kw: 'طلب order' },
  { id: 'ops.import', title: 'استيراد الطلبات', to: '/orders/import', mod: 'ops', group: 'daily', icon: FileSpreadsheet, need: ['Ops'], on: ['orderImport'], nav: 'التشغيل', kw: 'اكسل excel رفع' },
  { id: 'ops.dispatch', title: 'لوحة التوزيع', to: '/dispatch', mod: 'ops', group: 'daily', icon: Workflow, need: ['Ops'], nav: 'التشغيل', kw: 'جدولة توزيع اسناد' },
  { id: 'ops.trips', title: 'الرحلات', to: '/trips', mod: 'ops', group: 'daily', icon: Truck, need: ['Ops'], nav: 'التشغيل', kw: 'رحلة trip شحنة' },
  { id: 'ops.sites', title: 'تشغيل المواقع', to: '/sites', mod: 'ops', group: 'daily', icon: Building, need: ['Sites'], nav: 'التشغيل', kw: 'خزانات موقع tank' },
  { id: 'ops.returnables', title: 'القابلة للإرجاع', to: '/returnables', mod: 'ops', group: 'daily', icon: Boxes, need: ['Sites'], on: ['returnables'], nav: 'التشغيل', kw: 'طبالي براميل IBC' },
  { id: 'ops.equipment', title: 'سجل المعدات', to: '/equipment', mod: 'ops', group: 'master', icon: Cog, need: ['Sites'], on: ['equipment'], nav: 'التشغيل', kw: 'معدة مولد حفار' },
  { id: 'ops.fill-reports', title: 'تقارير التعبئة', to: '/fill-reports', mod: 'ops', group: 'daily', icon: FileCheck, need: ['FillReports'], nav: 'التوثيق والمطابقة', kw: 'مراجعة تقرير تعبئة' },
  { id: 'ops.loading-docs', title: 'توثيق التعبئة', to: '/loading-docs', mod: 'ops', group: 'daily', icon: Camera, need: ['FillReports'], nav: 'التوثيق والمطابقة', kw: 'صور سند تحميل' },
  { id: 'ops.fill-report', title: 'تقرير الكميات والعمليات', to: '/fill-report', mod: 'ops', group: 'reports', icon: FileChartColumn, need: ['Moves'], nav: 'التوثيق والمطابقة', kw: 'لترات كميات' },
  { id: 'ops.dashboard', title: 'لوحة التحكم', to: '/dashboard', mod: 'ops', group: 'reports', icon: ChartColumn, need: ['Ops'], nav: 'التقارير', kw: 'احصائيات تحليلات dashboard' },
  { id: 'ops.waiting', title: 'الانتظار عند البوابات', to: '/reports/waiting', mod: 'ops', group: 'reports', icon: Timer, need: ['Ops'], on: ['logistics'], nav: 'التقارير', kw: 'تأخير بوابة ارامكو' },
  enable('ops'),

  // ── المبيعات والعقود ──
  home('sales'),
  { id: 'sales.quotes', title: 'عروض الأسعار', to: '/quotes', mod: 'sales', group: 'daily', icon: FileText, need: ['Sales'], on: ['logistics'], nav: 'المبيعات والعقود', kw: 'عرض سعر quotation' },
  { id: 'sales.contracts', title: 'العقود والتعرفة', to: '/contracts', mod: 'sales', group: 'master', icon: FileSignature, need: ['Sales'], on: ['logistics', 'projects'], nav: 'المبيعات والعقود', kw: 'عقد تسعيرة tariff' },
  { id: 'sales.carriers', title: 'الناقلون', to: '/carriers', mod: 'sales', group: 'master', icon: Handshake, need: ['Sales'], on: ['logistics'], nav: 'المبيعات والعقود', kw: 'ناقل مقاول باطن' },
  enable('sales'),

  // ── المشاريع ──
  home('projects'),
  { id: 'proj.certificates', title: 'المستخلصات', to: '/projects/certificates', mod: 'projects', group: 'daily', icon: ClipboardCheck, need: ['Sales', 'Approve'], nav: 'المشاريع', kw: 'مستخلص شهادة انجاز' },
  { id: 'proj.change-orders', title: 'أوامر التغيير', to: '/projects/change-orders', mod: 'projects', group: 'daily', icon: GitCompareArrows, need: ['Sales', 'Approve', ['Ops', 'Edit']], nav: 'المشاريع' },
  { id: 'proj.contracts', title: 'عقود المشاريع وبنودها', to: '/contracts?type=project', mod: 'projects', group: 'master', icon: HardHat, need: ['Sales'], nav: 'المشاريع', kw: 'بنود عقد مشروع' },
  { id: 'proj.downtime', title: 'سجل التوقف', to: '/projects/downtime', mod: 'projects', group: 'daily', icon: PauseCircle, need: ['Sales', 'Approve', 'Ops'], nav: 'المشاريع', kw: 'توقف تعطل' },
  { id: 'proj.cost-centers', title: 'مراكز تكلفة المشاريع', to: '/projects/cost-centers', mod: 'projects', group: 'reports', icon: Landmark, need: ['Costs'], nav: 'المشاريع', kw: 'تكاليف مشروع' },
  enable('projects'),

  // ── الأسطول والعهد ──
  home('fleet'),
  { id: 'fleet.assign', title: 'الإسناد', to: '/assign', mod: 'fleet', group: 'daily', icon: UserRoundCheck, need: ['Assign'], nav: 'الأسطول والعهد', kw: 'اسناد سائق شاحنة اجازات' },
  // same rule as the server (DocumentService.CanSeeDates): office roles with «ملف المركبة» too, never the driver
  { id: 'fleet.documents', title: 'وثائق المركبات والسائقين', to: '/documents', mod: 'fleet', group: 'master', icon: IdCard, need: ['Documents', 'Ops', 'Master'], when: me => can(me, 'Documents') || can(me, 'Ops') || can(me, 'Master') || (can(me, 'VehicleFile') && me?.role !== 'Driver'), nav: 'الأسطول والعهد', kw: 'استمارة رخصة تأمين انتهاء' },
  { id: 'fleet.meters', title: 'العدادات', to: '/meters', mod: 'fleet', group: 'master', icon: Gauge, need: ['Meters'], nav: 'الأسطول والعهد', kw: 'عداد meter' },
  { id: 'fleet.custody', title: 'العُهد وقطع الغيار', to: '/custody', mod: 'fleet', group: 'daily', icon: Package, need: ['Custody'], nav: 'الأسطول والعهد', kw: 'عهدة قطع غيار اطارات' },
  { id: 'fleet.labels', title: 'ملصقات القطع', to: '/custody/labels', mod: 'fleet', group: 'settings', icon: TagIcon, need: ['Custody'], kw: 'باركود QR طباعة' },
  enable('fleet'),

  // ── المشتريات ──
  home('purchasing'),
  { id: 'pur.suppliers', title: 'الموردون', to: '/purchasing/suppliers', mod: 'purchasing', group: 'master', icon: Handshake, need: ['Purchasing', 'PurchaseApprove'], nav: 'المشتريات', kw: 'مورد supplier' },
  { id: 'pur.requests', title: 'طلبات الشراء', to: '/purchasing/requests', mod: 'purchasing', group: 'daily', icon: ShoppingCart, need: purAny, nav: 'المشتريات', kw: 'طلب شراء PR' },
  { id: 'pur.rfqs', title: 'طلبات عروض الأسعار', to: '/purchasing/rfqs', mod: 'purchasing', group: 'daily', icon: FileSearch, need: ['Purchasing', 'PurchaseApprove'], nav: 'المشتريات', kw: 'RFQ مقارنة عروض' },
  { id: 'pur.orders', title: 'أوامر الشراء', to: '/purchasing/orders', mod: 'purchasing', group: 'daily', icon: FileSignature, need: purAny, nav: 'المشتريات', kw: 'امر شراء PO' },
  { id: 'pur.receipts', title: 'استلام المشتريات', to: '/purchasing/receipts', mod: 'purchasing', group: 'daily', icon: PackageOpen, need: ['Receiving', 'Purchasing', 'Warehouses'], nav: 'المشتريات', kw: 'استلام GRN' },
  { id: 'pur.returns', title: 'مرتجعات المشتريات', to: '/purchasing/returns', mod: 'purchasing', group: 'daily', icon: Undo2, need: ['Receiving', 'Purchasing'], nav: 'المشتريات', kw: 'مرتجع' },
  { id: 'pur.landed', title: 'تكاليف الشحن والاستيراد', to: '/purchasing/landed-costs', mod: 'purchasing', group: 'daily', icon: Ship, need: ['Purchasing'], nav: 'المشتريات', kw: 'تكلفة واصلة جمارك' },
  { id: 'pur.matches', title: 'مطابقة فواتير الموردين', to: '/purchasing/matches', mod: 'purchasing', group: 'reports', icon: BadgeCheck, need: ['Purchasing', 'Costs'], nav: 'المشتريات', kw: 'مطابقة ثلاثية فاتورة مورد' },
  enable('purchasing'),

  // ── المستودعات ──
  home('warehouses'),
  { id: 'inv.items', title: 'دليل الأصناف', to: '/inventory/items', mod: 'warehouses', group: 'master', icon: Boxes, need: [...whAny, ...purAny], on: ['warehouses', 'purchasing'], nav: 'المستودعات', kw: 'صنف مادة item' },
  { id: 'inv.warehouses', title: 'المستودعات', to: '/inventory/warehouses', mod: 'warehouses', group: 'master', icon: Warehouse, need: whAny, nav: 'المستودعات', kw: 'مخزن مستودع' },
  { id: 'inv.issues', title: 'أذونات الصرف', to: '/inventory/issues', mod: 'warehouses', group: 'daily', icon: PackageMinus, need: whAny, nav: 'المستودعات', kw: 'صرف اذن' },
  { id: 'inv.transfers', title: 'التحويلات', to: '/inventory/transfers', mod: 'warehouses', group: 'daily', icon: ArrowLeftRight, need: whAny, nav: 'المستودعات', kw: 'تحويل نقل' },
  { id: 'inv.adjustments', title: 'تسويات المخزون', to: '/inventory/adjustments', mod: 'warehouses', group: 'daily', icon: Scale, need: whAny, nav: 'المستودعات', kw: 'تسوية' },
  { id: 'inv.stocktakes', title: 'الجرد', to: '/inventory/stocktakes', mod: 'warehouses', group: 'daily', icon: ClipboardPen, need: whAny, nav: 'المستودعات', kw: 'جرد stocktake' },
  { id: 'inv.stock', title: 'الأرصدة والتقارير', to: '/inventory/stock', mod: 'warehouses', group: 'reports', icon: Coins, need: whAny, nav: 'المستودعات', kw: 'رصيد مخزون' },
  { id: 'inv.valuation', title: 'تقييم المخزون', to: '/inventory/stock?tab=valuation', mod: 'warehouses', group: 'reports', icon: CircleDollarSign, need: whAny, kw: 'قيمة المخزون متوسط مرجح' },
  { id: 'inv.slow', title: 'الأصناف بطيئة الحركة', to: '/inventory/stock?tab=slow', mod: 'warehouses', group: 'reports', icon: TrendingDown, need: whAny, kw: 'راكد' },
  { id: 'inv.reorder', title: 'إعادة الطلب', to: '/inventory/stock?tab=reorder', mod: 'warehouses', group: 'reports', icon: ShoppingCart, need: whAny, kw: 'حد الطلب نواقص' },
  enable('warehouses'),

  // ── الصيانة ──
  home('maintenance'),
  { id: 'mnt.plans', title: 'الصيانة الوقائية', to: '/maintenance/plans', mod: 'maintenance', group: 'master', icon: CalendarClock, need: ['Maintenance'], nav: 'الصيانة', kw: 'خطة صيانة دورية' },
  { id: 'mnt.work-orders', title: 'أوامر الصيانة', to: '/maintenance/work-orders', mod: 'maintenance', group: 'daily', icon: Wrench, need: ['Maintenance'], nav: 'الصيانة', kw: 'امر عمل ورشة' },
  { id: 'mnt.costs', title: 'تكاليف الصيانة', to: '/maintenance/costs', mod: 'maintenance', group: 'reports', icon: ChartColumn, need: ['Maintenance'], nav: 'الصيانة' },
  enable('maintenance'),

  // ── مركز الخدمة ──
  home('workshop'),
  { id: 'ws.customers', title: 'العملاء والمركبات', to: '/workshop/customers', mod: 'workshop', group: 'master', icon: UserRound, need: wsR, nav: 'مركز الخدمة', kw: 'عميل سيارة' },
  { id: 'ws.jobs', title: 'أوامر الخدمة', to: '/workshop/jobs', mod: 'workshop', group: 'daily', icon: CarFront, need: wsR, nav: 'مركز الخدمة', kw: 'كرت عمل job card' },
  { id: 'ws.reports', title: 'تقارير مركز الخدمة', to: '/workshop/reports', mod: 'workshop', group: 'reports', icon: ChartColumn, need: wsR, nav: 'مركز الخدمة' },
  { id: 'ws.setup', title: 'إعدادات مركز الخدمة', to: '/workshop/setup', mod: 'workshop', group: 'settings', icon: Settings2, need: wsR, nav: 'مركز الخدمة', kw: 'ماركات فنيين' },
  enable('workshop'),

  // ── المالية ──
  home('finance'),
  { id: 'fin.invoices', title: 'الفواتير', to: '/invoices', mod: 'finance', group: 'daily', icon: ReceiptText, need: ['Costs'], nav: 'المالية', kw: 'فاتورة عميل تحصيل' },
  { id: 'fin.allowances', title: 'ردود السائقين', to: '/allowances', mod: 'finance', group: 'daily', icon: Wallet, need: ['Costs'], on: ['logistics'], nav: 'المالية', kw: 'بدل رد سائق' },
  { id: 'fin.carrier-bills', title: 'فواتير الناقلين', to: '/carrier-bills', mod: 'finance', group: 'daily', icon: Receipt, need: ['Costs'], on: ['logistics'], nav: 'المالية', kw: 'فاتورة ناقل مورد' },
  { id: 'fin.costs', title: 'تكاليف التشغيل', to: '/costs', mod: 'finance', group: 'daily', icon: CircleDollarSign, need: ['Costs'], on: ['logistics'], nav: 'المالية', kw: 'ديزل مصروف' },
  { id: 'fin.aging', title: 'أعمار الديون', to: '/aging', mod: 'finance', group: 'reports', icon: Scale, need: ['Costs'], nav: 'المالية', kw: 'ذمم مدينة receivables' },
  { id: 'fin.payables', title: 'أعمار الذمم الدائنة', to: '/aging?tab=payables', mod: 'finance', group: 'reports', icon: Scale, need: ['Costs'], kw: 'ناقلين موردين payables' },
  { id: 'fin.profit', title: 'الربحية', to: '/profit', mod: 'finance', group: 'reports', icon: ChartNoAxesCombined, need: ['Costs'], on: ['logistics'], nav: 'المالية', kw: 'ربح هامش' },
  enable('finance'),

  // ── الفوترة الإلكترونية ──
  home('einvoicing'),
  { id: 'einv.monitor', title: 'الفوترة الإلكترونية', to: '/einvoicing', mod: 'einvoicing', group: 'daily', icon: ShieldCheck, need: ['EInvoicing'], nav: 'المالية', text: 'متابعة المستندات المرسلة وحالتها', kw: 'فاتورة زاتكا ZATCA هيئة الزكاة' },
  { id: 'einv.rejected', title: 'المستندات المرفوضة', to: '/einvoicing?status=rejected', mod: 'einvoicing', group: 'reports', icon: FileText, need: ['EInvoicing'], kw: 'رفض فاتورة زاتكا' },
  { id: 'einv.overdue', title: 'المبسطة المتأخرة عن الإبلاغ', to: '/einvoicing?status=overdue', mod: 'einvoicing', group: 'reports', icon: Timer, need: ['EInvoicing'], kw: '24 ساعة' },
  { id: 'einv.settings', title: 'إعدادات الفوترة الإلكترونية', to: '/einvoicing/settings', mod: 'einvoicing', group: 'settings', icon: Settings2, need: ['EInvoicing'], kw: 'شهادة CSID وحدة EGS' },

  // ── المحاسبة ──
  home('accounting'),
  { id: 'acct.home', title: 'لوحة المحاسبة', to: '/accounting', mod: 'accounting', group: 'reports', icon: BookOpenCheck, need: acct, nav: 'المحاسبة', kw: 'محاسبة مالية' },
  { id: 'acct.accounts', title: 'دليل الحسابات', to: '/accounting/accounts', mod: 'accounting', group: 'master', icon: ListChecks, need: acct, kw: 'شجرة الحسابات chart of accounts' },
  { id: 'acct.opening', title: 'الأرصدة الافتتاحية', to: '/accounting/opening', mod: 'accounting', group: 'master', icon: Upload, need: acct, kw: 'رصيد افتتاحي' },
  { id: 'acct.banks', title: 'البنوك والمطابقة', to: '/accounting/banks', mod: 'accounting', group: 'master', icon: Landmark, need: acct, nav: 'المحاسبة', kw: 'بنك صندوق' },
  { id: 'acct.assets', title: 'الأصول الثابتة', to: '/accounting/assets', mod: 'accounting', group: 'master', icon: Truck, need: acct, nav: 'المحاسبة', kw: 'اهلاك اصل' },
  { id: 'acct.currencies', title: 'العملات وإعادة التقييم', to: '/accounting/currencies', mod: 'accounting', group: 'master', icon: Coins, need: acct, kw: 'سعر صرف عملة' },
  { id: 'acct.journal', title: 'اليومية العامة', to: '/accounting/journal', mod: 'accounting', group: 'daily', icon: BookOpen, need: acct, nav: 'المحاسبة', kw: 'قيد قيود يومية journal' },
  { id: 'acct.journal-new', title: 'قيد يدوي جديد', to: '/accounting/journal/new', mod: 'accounting', group: 'daily', icon: BookOpen, need: [['Accounting', 'Edit']], kw: 'قيد جديد' },
  { id: 'acct.vouchers', title: 'سندات القبض والصرف', to: '/accounting/vouchers', mod: 'accounting', group: 'daily', icon: ReceiptText, need: acct, nav: 'المحاسبة', kw: 'سند قبض صرف دفع' },
  { id: 'acct.cheques', title: 'الشيكات', to: '/accounting/cheques', mod: 'accounting', group: 'daily', icon: FileText, need: acct, nav: 'المحاسبة', kw: 'شيك حافظة' },
  { id: 'acct.cash-custody', title: 'العهد النقدية', to: '/accounting/cash-custody', mod: 'accounting', group: 'daily', icon: HandCoins, need: acct, kw: 'عهدة نقدية تسوية' },
  { id: 'acct.notes', title: 'الإشعارات الدائنة والمدينة', to: '/accounting/notes', mod: 'accounting', group: 'daily', icon: FileText, need: acct, kw: 'اشعار دائن مدين مرتجع' },
  { id: 'acct.reconciliation', title: 'المطابقة البنكية', to: '/accounting/reconciliation', mod: 'accounting', group: 'daily', icon: CheckCheck, need: acct, kw: 'كشف بنك مطابقة' },
  { id: 'acct.posting', title: 'ترحيل المستندات', to: '/accounting/posting', mod: 'accounting', group: 'daily', icon: CheckCheck, need: acct, kw: 'ترحيل اعتماد مصروفات' },
  { id: 'acct.overhead', title: 'توزيع المصروفات العامة', to: '/accounting/overhead', mod: 'accounting', group: 'daily', icon: PieChart, need: acct, kw: 'تحميل غير مباشرة' },
  { id: 'acct.facilities', title: 'التسهيلات البنكية والبطاقات', to: '/accounting/facilities', mod: 'accounting', group: 'daily', icon: Landmark, need: acct, kw: 'تسهيل قرض بطاقة' },
  { id: 'acct.vat', title: 'ضريبة القيمة المضافة', to: '/accounting/vat', mod: 'accounting', group: 'reports', icon: Receipt, need: acct, nav: 'المحاسبة', kw: 'اقرار ضريبي VAT' },
  { id: 'acct.reports', title: 'التقارير المالية', to: '/accounting/reports', mod: 'accounting', group: 'reports', icon: FileChartColumn, need: acct, nav: 'المحاسبة', kw: 'قوائم مالية' },
  { id: 'acct.tb', title: 'ميزان المراجعة', to: '/accounting/reports?tab=tb', mod: 'accounting', group: 'reports', icon: Scale, need: acct, kw: 'trial balance' },
  { id: 'acct.ledger', title: 'دفتر الأستاذ', to: '/accounting/reports?tab=ledger', mod: 'accounting', group: 'reports', icon: BookOpen, need: acct, kw: 'ledger كشف حساب' },
  { id: 'acct.is', title: 'قائمة الدخل', to: '/accounting/reports?tab=is', mod: 'accounting', group: 'reports', icon: ChartColumn, need: acct, kw: 'ارباح وخسائر income statement' },
  { id: 'acct.bs', title: 'المركز المالي', to: '/accounting/reports?tab=bs', mod: 'accounting', group: 'reports', icon: Scale, need: acct, kw: 'ميزانية balance sheet' },
  { id: 'acct.cf', title: 'التدفقات النقدية', to: '/accounting/reports?tab=cf', mod: 'accounting', group: 'reports', icon: ArrowLeftRight, need: acct, kw: 'cash flow' },
  { id: 'acct.parties', title: 'كشوف الحسابات', to: '/accounting/parties', mod: 'accounting', group: 'reports', icon: UsersIcon, need: acct, nav: 'المحاسبة', kw: 'كشف حساب عميل ناقل مورد' },
  { id: 'acct.budgets', title: 'الموازنات', to: '/accounting/budgets', mod: 'accounting', group: 'settings', icon: Target, need: acct, kw: 'موازنة تقديرية' },
  { id: 'acct.credit', title: 'حدود الائتمان وتصنيف العملاء', to: '/accounting/credit', mod: 'accounting', group: 'settings', icon: Wallet, need: acct, kw: 'حد ائتمان' },
  { id: 'acct.periods', title: 'السنوات والفترات المالية', to: '/accounting/periods', mod: 'accounting', group: 'settings', icon: CalendarRange, need: acct, kw: 'اقفال فترة سنة مالية' },
  { id: 'acct.mappings', title: 'ربط الحسابات', to: '/accounting/mappings', mod: 'accounting', group: 'settings', icon: Link2, need: acct, kw: 'توجيه محاسبي' },
  { id: 'acct.payroll-events', title: 'أحداث الرواتب في الدفاتر', to: '/accounting/payroll-events', mod: 'accounting', group: 'settings', icon: UsersRound, need: acct, kw: 'رواتب ترحيل' },
  { id: 'acct.trade-events', title: 'أحداث التجارة في الدفاتر', to: '/accounting/trade-events', mod: 'accounting', group: 'settings', icon: BadgeDollarSign, need: acct, kw: 'تخليص شحن ساحات' },
  { id: 'acct.inventory-events', title: 'أحداث المخزون في الدفاتر', to: '/accounting/inventory-events', mod: 'accounting', group: 'settings', icon: Boxes, need: acct, kw: 'مخزون مشتريات ترحيل' },
  enable('accounting'),

  // ── الموارد البشرية ──
  home('hr'),
  { id: 'hr.employees', title: 'الموظفون', to: '/hr/employees', mod: 'hr', group: 'master', icon: UsersRound, need: ['Hr'], nav: 'الموارد البشرية', kw: 'موظف ملف employee' },
  { id: 'hr.org', title: 'الهيكل التنظيمي', to: '/hr/org', mod: 'hr', group: 'master', icon: FolderTree, need: ['Hr'], nav: 'الموارد البشرية', kw: 'ادارات اقسام وظائف' },
  { id: 'hr.documents', title: 'وثائق الموظفين', to: '/hr/documents', mod: 'hr', group: 'master', icon: IdCard, need: ['Hr'], nav: 'الموارد البشرية', kw: 'اقامة جواز هوية' },
  { id: 'hr.leaves', title: 'الإجازات', to: '/hr/leaves', mod: 'hr', group: 'daily', icon: CalendarDays, need: ['Hr'], nav: 'الموارد البشرية', kw: 'اجازة leave' },
  { id: 'hr.attendance', title: 'الحضور والدوام', to: '/hr/attendance', mod: 'hr', group: 'daily', icon: CalendarClock, need: ['Hr'], nav: 'الموارد البشرية', kw: 'بصمة تأخير غياب' },
  { id: 'hr.training', title: 'التدريب والتقييم', to: '/hr/training', mod: 'hr', group: 'daily', icon: GraduationCap, need: ['Hr'], nav: 'الموارد البشرية', kw: 'دورة تقييم اداء' },
  { id: 'hr.self', title: 'خدماتي', to: '/my-hr', mod: 'hr', group: 'daily', icon: UserRound, when: notDriver, nav: 'الموارد البشرية', kw: 'خدمة ذاتية طلب اجازة قسيمة راتب' },
  enable('hr'),

  // ── الرواتب ──
  home('payroll'),
  { id: 'pay.runs', title: 'الرواتب', to: '/hr/payroll', mod: 'payroll', group: 'daily', icon: Wallet, need: ['Payroll'], nav: 'الموارد البشرية', text: 'مسير الرواتب الشهري واعتماده وصرفه', kw: 'مسير راتب payroll' },
  { id: 'pay.adjustments', title: 'المكافآت والخصومات والسلف', to: '/hr/payroll/adjustments', mod: 'payroll', group: 'daily', icon: HandCoins, need: ['Payroll'], nav: 'الموارد البشرية', kw: 'مكافأة خصم سلفة قرض' },
  { id: 'pay.eos', title: 'نهاية الخدمة', to: '/hr/eos', mod: 'payroll', group: 'daily', icon: Award, need: ['Payroll'], nav: 'الموارد البشرية', kw: 'مكافأة نهاية الخدمة تسوية' },
  { id: 'pay.cost', title: 'تكلفة الرواتب الشهرية', to: '/bi#payroll', mod: 'payroll', group: 'reports', icon: ChartColumn, need: ['Payroll'], kw: 'تكلفة رواتب شهرية' },
  { id: 'pay.settings', title: 'إعدادات الرواتب', to: '/hr/payroll/settings', mod: 'payroll', group: 'settings', icon: Settings2, need: ['Payroll'], kw: 'تأمينات GOSI بدلات' },
  enable('payroll'),

  // ── علاقات العملاء ──
  { id: 'home.crm', title: 'علاقات العملاء', to: '/crm', mod: 'crm', group: 'home', icon: Contact, need: ['Crm'], nav: 'التجارة واللوجستيات', kw: 'CRM عملاء' },
  { id: 'crm.customers', title: 'العملاء (ملف 360)', text: 'التصنيف والدرجة وجهات الاتصال وكل ما يخص العميل', to: '/crm/customers', mod: 'crm', group: 'master', icon: Building2, need: ['Crm'] },
  { id: 'crm.lookups', title: 'التصنيفات والدرجات والقطاعات', text: 'المجموعات، المناطق، المصادر، أسباب الخسارة، أنواع الشكاوى', to: '/crm/lookups', mod: 'crm', group: 'master', icon: Tags, need: ['Crm'] },
  { id: 'crm.campaigns', title: 'الحملات', to: '/crm/campaigns', mod: 'crm', group: 'master', icon: Megaphone, need: ['Crm'] },
  { id: 'crm.leads', title: 'العملاء المحتملون', text: 'تسجيل وتأهيل وتحويل لفرصة', to: '/crm/leads', mod: 'crm', group: 'daily', icon: UserPlus, need: ['Crm'], kw: 'lead' },
  { id: 'crm.opportunities', title: 'الفرص البيعية', text: 'المراحل والقيمة والاحتمال', to: '/crm/opportunities', mod: 'crm', group: 'daily', icon: Target, need: ['Crm'], kw: 'opportunity صفقة' },
  { id: 'crm.activities', title: 'الأنشطة والمتابعات', text: 'اتصالات وزيارات واجتماعات بتذكير', to: '/crm/activities', mod: 'crm', group: 'daily', icon: Activity, need: ['Crm'] },
  { id: 'crm.tickets', title: 'الشكاوى', text: 'بمدة حل (SLA)', to: '/crm/tickets', mod: 'crm', group: 'daily', icon: LifeBuoy, need: ['Crm'], kw: 'شكوى تذكرة' },
  ...tradeReports('crm', '/crm', ['Crm'], CRM_REPORTS),
  { id: 'crm.settings', title: 'مدد الحل واحتمالات المراحل', to: '/crm/settings', mod: 'crm', group: 'settings', icon: Settings2, need: ['Crm'] },
  enable('crm'),

  // ── التخليص الجمركي ──
  { id: 'home.customs', title: 'التخليص الجمركي', to: '/customs', mod: 'customs', group: 'home', icon: Container, need: ['Customs'], nav: 'التجارة واللوجستيات', kw: 'جمارك تخليص' },
  { id: 'customs.charges', title: 'بنود المعاملات', text: 'خدمات، مصروفات على حساب العميل، تكاليف', to: '/customs/lookups?kind=customs.charge', mod: 'customs', group: 'master', icon: Tags, need: ['Customs'] },
  { id: 'customs.agents', title: 'الوكلاء الملاحيون', to: '/customs/lookups?kind=trade.agent', mod: 'customs', group: 'master', icon: Anchor, need: ['Customs'] },
  { id: 'customs.ports', title: 'الموانئ والمنافذ', to: '/customs/lookups?kind=trade.port', mod: 'customs', group: 'master', icon: Anchor, need: ['Customs'] },
  { id: 'customs.offices', title: 'المكاتب الجمركية', to: '/customs/lookups?kind=customs.office', mod: 'customs', group: 'master', icon: Landmark, need: ['Customs'] },
  { id: 'customs.hs', title: 'رموز النظام المنسق', to: '/customs/lookups?kind=customs.hs', mod: 'customs', group: 'master', icon: ListChecks, need: ['Customs'], kw: 'HS code' },
  { id: 'customs.openings', title: 'الأرصدة الافتتاحية', to: '/customs/openings', mod: 'customs', group: 'master', icon: Scale, need: ['Customs'] },
  { id: 'customs.agreements', title: 'عروض الأسعار والعقود', to: '/customs/agreements', mod: 'customs', group: 'daily', icon: FileSignature, need: ['Customs'] },
  { id: 'customs.txns', title: 'معاملات التخليص', text: 'من استلام المستندات إلى التسليم', to: '/customs/txns', mod: 'customs', group: 'daily', icon: ClipboardList, need: ['Customs'], kw: 'بيان جمركي بوليصة' },
  { id: 'customs.payment-requests', title: 'طلبات الصرف', text: 'رسوم وجمارك على حساب العميل', to: '/customs/payment-requests', mod: 'customs', group: 'daily', icon: Wallet, need: ['Customs'] },
  { id: 'customs.invoices', title: 'فواتير التخليص', to: '/customs/invoices', mod: 'customs', group: 'daily', icon: ReceiptText, need: ['Customs'] },
  ...tradeReports('customs', '/customs', ['Customs'], CUSTOMS_REPORTS),
  { id: 'customs.statement', title: 'كشف حساب عميل', to: '/customs/statement', mod: 'customs', group: 'reports', icon: BookOpen, need: ['Customs'] },
  { id: 'customs.balances', title: 'أرصدة العملاء وأعمار الديون', to: '/customs/balances', mod: 'customs', group: 'reports', icon: Scale, need: ['Customs'] },
  { id: 'customs.events', title: 'الأحداث المحاسبية', text: 'ما رُفع لوحدة المحاسبة', to: '/customs/events', mod: 'customs', group: 'settings', icon: BadgeDollarSign, need: ['Customs'] },
  enable('customs'),

  // ── الشحن الدولي ──
  { id: 'home.shipping', title: 'الشحن الدولي', to: '/shipping', mod: 'shipping', group: 'home', icon: Ship, need: ['Shipping'], nav: 'التجارة واللوجستيات', kw: 'شحن بحري جوي' },
  { id: 'shipping.ports', title: 'الموانئ والمطارات والمنافذ', to: '/shipping/lookups?kind=trade.port', mod: 'shipping', group: 'master', icon: Anchor, need: ['Shipping'] },
  { id: 'shipping.lines', title: 'الخطوط الملاحية وشركات الطيران', to: '/shipping/lookups?kind=shipping.line', mod: 'shipping', group: 'master', icon: Ship, need: ['Shipping'] },
  { id: 'shipping.agents', title: 'الوكلاء', to: '/shipping/lookups?kind=trade.agent', mod: 'shipping', group: 'master', icon: Flag, need: ['Shipping'] },
  { id: 'shipping.charges', title: 'بنود الشحن', text: 'أجور الشحن، رسوم المنشأ والوصول', to: '/shipping/lookups?kind=shipping.charge', mod: 'shipping', group: 'master', icon: Tags, need: ['Shipping'] },
  { id: 'shipping.openings', title: 'الأرصدة الافتتاحية', to: '/shipping/openings', mod: 'shipping', group: 'master', icon: Scale, need: ['Shipping'] },
  { id: 'shipping.shipments', title: 'الشحنات والحجوزات', text: 'بحري، جوي، بري', to: '/shipping/shipments', mod: 'shipping', group: 'daily', icon: Plane, need: ['Shipping'], kw: 'حجز شحنة' },
  { id: 'shipping.invoices', title: 'فواتير الشحن', to: '/shipping/invoices', mod: 'shipping', group: 'daily', icon: ReceiptText, need: ['Shipping'] },
  ...tradeReports('shipping', '/shipping', ['Shipping'], SHIPPING_REPORTS),
  { id: 'shipping.statement', title: 'كشف حساب عميل', to: '/shipping/statement', mod: 'shipping', group: 'reports', icon: BookOpen, need: ['Shipping'] },
  { id: 'shipping.balances', title: 'أرصدة العملاء', to: '/shipping/balances', mod: 'shipping', group: 'reports', icon: Scale, need: ['Shipping'] },
  { id: 'shipping.events', title: 'الأحداث المحاسبية', to: '/shipping/events', mod: 'shipping', group: 'settings', icon: BadgeDollarSign, need: ['Shipping'] },
  enable('shipping'),

  // ── ساحات التخزين ──
  { id: 'home.yards', title: 'ساحات التخزين', to: '/yards', mod: 'yards', group: 'home', icon: Warehouse, need: ['Yards'], nav: 'التجارة واللوجستيات', kw: 'ساحة حاويات تخزين' },
  { id: 'yards.setup', title: 'الساحات والمناطق والسعة', to: '/yards/setup', mod: 'yards', group: 'master', icon: Warehouse, need: ['Yards'] },
  { id: 'yards.contracts', title: 'عقود التخزين والتعرفة', text: 'سعر يومي لكل وحدة بعد أيام السماح', to: '/yards/contracts', mod: 'yards', group: 'master', icon: FileSignature, need: ['Yards'] },
  { id: 'yards.lookups', title: 'خدمات الساحات', to: '/yards/lookups', mod: 'yards', group: 'master', icon: Settings2, need: ['Yards'] },
  { id: 'yards.openings', title: 'الأرصدة الافتتاحية', to: '/yards/openings', mod: 'yards', group: 'master', icon: Scale, need: ['Yards'] },
  { id: 'yards.gate-in', title: 'دخول البوابة', text: 'الحالة والشاحنة والسائق والصور', to: '/yards/gate-in', mod: 'yards', group: 'daily', icon: LogIn, need: ['Yards'] },
  { id: 'yards.items', title: 'المخزون والخروج والنقل', to: '/yards/items', mod: 'yards', group: 'daily', icon: Boxes, need: ['Yards'] },
  { id: 'yards.billing', title: 'فوترة التخزين الدورية', to: '/yards/billing', mod: 'yards', group: 'daily', icon: ReceiptText, need: ['Yards'] },
  { id: 'yards.invoices', title: 'فواتير التخزين', to: '/yards/invoices', mod: 'yards', group: 'daily', icon: ReceiptText, need: ['Yards'] },
  ...tradeReports('yards', '/yards', ['Yards'], YARDS_REPORTS),
  { id: 'yards.statement', title: 'كشف حساب عميل', to: '/yards/statement', mod: 'yards', group: 'reports', icon: BookOpen, need: ['Yards'] },
  { id: 'yards.balances', title: 'أرصدة العملاء', to: '/yards/balances', mod: 'yards', group: 'reports', icon: Scale, need: ['Yards'] },
  { id: 'yards.events', title: 'الأحداث المحاسبية', to: '/yards/events', mod: 'yards', group: 'settings', icon: BadgeDollarSign, need: ['Yards'] },
  enable('yards'),

  // ── الإدارة ──
  home('admin'),
  { id: 'admin.master', title: 'البيانات الأساسية', to: '/master', mod: 'admin', group: 'master', icon: Database, need: ['Master'], nav: 'الإدارة', kw: 'عملاء سائقين شاحنات محطات master data' },
  { id: 'admin.users', title: 'المستخدمون والصلاحيات', to: '/users', mod: 'admin', group: 'settings', icon: UsersIcon, need: ['Users'], nav: 'الإدارة', kw: 'مستخدم صلاحية دور users' },
  { id: 'admin.modules', title: 'وحدات النظام', to: '/admin/modules', mod: 'admin', group: 'settings', icon: LayoutGrid, need: ['Users'], nav: 'الإدارة', kw: 'تفعيل ايقاف وحدة' },
  { id: 'admin.security', title: 'الأمان والجلسات', to: '/security', mod: 'admin', group: 'settings', icon: ShieldCheck, nav: 'الإدارة', kw: 'كلمة مرور جلسات تحقق بخطوتين' },
  { id: 'admin.history', title: 'سجل الشاشات الأخيرة', to: '/bi#recent', mod: 'admin', group: 'reports', icon: History, when: notDriver, kw: 'اخر الشاشات المفضلة' },
]

// ── access ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const has = (me: Me | undefined, n: Need) => typeof n === 'string' ? can(me, n) : can(me, n[0], n[1])
/** Is the module on for the company (its own «وحدات النظام» keys; none = always)? */
export function modOn(me: Me | undefined, mod: string) {
  const m = modDef(mod)
  return !m?.on?.length || m.on.some(k => moduleOn(me, k))
}
/** May this user open the screen: one of its sections, one of its company modules on, and its own rule. */
export function allowed(s: ScreenDef, me?: Me) {
  if (!me) return false
  const on = s.on ?? modDef(s.mod)?.on ?? []
  if (on.length && !on.some(k => moduleOn(me, k))) return false
  if (s.need?.length && !s.need.some(n => has(me, n))) return false
  return s.when ? s.when(me) : true
}
/** Screens of a module the user may open (its home page excluded). */
export const moduleScreens = (mod: string, me?: Me) => SCREENS.filter(s => s.mod === mod && s.group !== 'home' && allowed(s, me))
/** Is the module's home page shown: the module on and at least one of its section-gated screens (not «تفعيل الوحدة») open to the user —
 *  screens every account has (security, «خدماتي») alone never make a home page appear. */
export const homeVisible = (mod: string, me?: Me) => modOn(me, mod) && moduleScreens(mod, me).some(s => !s.id.endsWith('.enable') && !!s.need?.length)
/** Every screen the user may open (home pages only when visible). */
export const visibleScreens = (me?: Me) => SCREENS.filter(s => s.group === 'home' ? homeVisible(s.mod, me) && allowed(s, me) : allowed(s, me))
export const screenById = (id: string) => SCREENS.find(s => s.id === id)

/** The registry screen of a URL: exact route (with its query) first, then the longest route that is a prefix (a record page belongs to its list). */
export function screenOfPath(pathname: string, search: string, list: ScreenDef[] = SCREENS): ScreenDef | undefined {
  const full = pathname + (search && search !== '?' ? search : '')
  const exact = list.find(s => s.to === full) ?? list.find(s => s.to === pathname && !s.to.includes('?'))
  if (exact) return exact
  return list.filter(s => !s.to.includes('?') && !s.to.includes('#') && s.to !== '/' && pathname.startsWith(s.to + '/')).sort((a, b) => b.to.length - a.to.length)[0]
}

// ── search (Arabic folding) ─────────────────────────────────────────────────────────────────────────────────────────

/** Folds Arabic letter forms like the server (ArabicText.Normalize): أ/إ/آ/ٱ → ا، ة → ه، ى/ئ → ي، ؤ → و، no diacritics or tatweel, Arabic-Indic digits → 0-9, lower case. */
export function fold(s: string) {
  return s.toLowerCase()
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').replace(/ة/g, 'ه').replace(/[ىئ]/g, 'ي').replace(/ؤ/g, 'و')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0))
    // removes tatweel and the diacritics themselves (each mark on its own), as the server does
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[\u0640\u064B-\u065F\u0670]/g, '').replace(/\s+/g, ' ').trim()
}
/** Drops the Arabic article «ال» so «فاتورة» finds «الفواتير»'s neighbours by stem. */
const stem = (w: string) => w.length > 4 && w.startsWith('ال') ? w.slice(2) : w
/** Score of a screen for a query: every word must match the title, the line under it, the keywords or the module's name (0 = no match). */
export function scoreScreen(s: ScreenDef, q: string) {
  const words = fold(q).split(' ').filter(Boolean).map(stem)
  if (!words.length) return 0
  const title = fold(s.title), text = fold(`${s.text ?? ''} ${s.kw ?? ''} ${modDef(s.mod)?.title ?? ''}`)
  let score = 0
  for (const w of words) {
    if (title.startsWith(w)) score += 4
    else if (title.split(' ').some(t => stem(t).startsWith(w))) score += 3
    else if (title.includes(w)) score += 2
    else if (text.includes(w)) score += 1
    else return 0
  }
  return score
}
export function searchScreens(list: ScreenDef[], q: string, limit = 50) {
  return list.map(s => ({ s, n: scoreScreen(s, q) })).filter(x => x.n > 0).sort((a, b) => b.n - a.n || a.s.title.length - b.s.title.length).slice(0, limit).map(x => x.s)
}
