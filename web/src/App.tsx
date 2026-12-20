import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import qrcode from 'qrcode-generator'
import {
  Building, Camera, ChartColumn, CircleX, ClipboardList, Clock, Database, Eye, EyeOff, FileChartColumn, FileCheck, Gauge, IdCard, KeyRound, ListTodo, LoaderCircle,
  Lock, LogIn, Package, FileText, ReceiptText, FileSignature, Handshake, Wallet, Receipt, CircleDollarSign, ChartNoAxesCombined, PackageCheck, Scale, ShieldCheck, Siren, Truck, User, UserRoundCheck, Users as UsersIcon, Workflow, type LucideIcon,
  BookOpen, Calculator, ClipboardCheck, GitCompareArrows, HardHat, PauseCircle, Landmark, Boxes, Cog, FileSpreadsheet, LayoutGrid, Timer, ShieldCheck as EInvoiceIcon,
  Award, CalendarDays, FolderTree, GraduationCap, HandCoins, IdCard as IdBadge, UserRound, UsersRound, CalendarClock,
  Contact, Container, Ship, Warehouse,
} from 'lucide-react'
import { api, can, enrollMfa, login, moduleOn, verifyMfa, type LoginStep, type Me } from './api'
import { Sidebar, Topbar, type NavItem } from './shell'
import { Spinner } from './ds'
import Dashboard from './pages/Dashboard'
import Trips from './pages/Trips'
import TripPage from './pages/TripPage'
import WaitingReport from './pages/WaitingReport'
import FillReport from './pages/FillReport'
import Security from './pages/Security'
import MasterData from './pages/MasterData'
import Assignments from './pages/Assignments'
import Users from './pages/Users'
import Meters from './pages/Meters'
import Attendance from './pages/Attendance'
import FillReports from './pages/FillReports'
import LoadingDocs from './pages/LoadingDocs'
import Custody from './pages/Custody'
import PartView from './pages/PartView'
import TruckFile from './pages/TruckFile'
import PartLabels from './pages/PartLabels'
import MyCustody from './pages/MyCustody'
import Orders from './pages/Orders'
import OrderHub from './pages/OrderHub'
import Reconciliation from './pages/Reconciliation'
import Dispatch from './pages/Dispatch'
import Documents, { DocumentView } from './pages/Documents'
import SiteOps, { SitesList } from './pages/Sites'
import Disruptions from './pages/Disruptions'
import WorkBoard from './pages/WorkBoard'
import Carriers from './pages/Carriers'
import Contracts from './pages/Contracts'
import ContractView from './pages/ContractView'
import Invoices, { InvoiceView } from './pages/Invoices'
import AgingPage from './pages/Aging'
import EInvoicingMonitor, { EInvoicingSettings } from './pages/EInvoicing'
import Quotes, { QuoteNew, QuoteView } from './pages/Quotes'
import Allowances from './pages/Allowances'
import CarrierBills from './pages/CarrierBills'
import Costs from './pages/Costs'
import Profit from './pages/Profit'
import Palette from './Palette'
import Portal from './portal/Portal'
import { isPortalRole } from './portal/common'
import OrderImport, { OrderImportBatch } from './pages/OrderImport'
import Returnables, { ReturnableLabels } from './pages/Returnables'
import EquipmentList, { EquipmentLabels, EquipmentView } from './pages/Equipment'
import Modules from './pages/Modules'
import AcctHome, { AcctMappings, AcctOpening, AcctPeriods, AcctPosting } from './pages/AcctHome'
import AcctJournal, { AcctAccounts, JournalForm, JournalView } from './pages/AcctJournal'
import AcctReports from './pages/AcctReports'
import AcctParties, { AcctCredit, AcctNotes, NoteView } from './pages/AcctParties'
import AcctPayroll from './pages/AcctPayroll'
import { AcctTradeEvents } from './pages/AcctModuleEvents'
import AcctVouchers, { AcctCashCustody, AcctCheques, AcctFacilities, VoucherView } from './pages/AcctTreasury'
import AcctBanks, { AcctReconciliation, AcctVat } from './pages/AcctBank'
import AcctAssets, { AcctBudgets, AcctCurrencies, AcctOverhead } from './pages/AcctPlanning'
import DriverFile from './pages/DriverFile'
import { Gate } from './sitegaps'
import { CertificatesList, CertificateView, ChangeOrderForm, ChangeOrderView, ChangeOrdersList } from './pages/Projects'
import { CostCenterView, CostCenters, Downtime } from './pages/ProjectOps'
import { EmployeeFile, Employees, HrDocuments, Org, Training } from './hr/People'
import { HrAttendance, Leaves } from './hr/Time'
import { Eos, PayrollAdjustments, PayrollRun, PayrollRuns, PayrollSettings } from './hr/Pay'
import { MyHr } from './hr/MyHr'
import Crm from './pages/trade/Crm'
import Customs from './pages/trade/Customs'
import Shipping from './pages/trade/Shipping'
import Yards from './pages/trade/Yards'
import { TradeInvoiceView } from './pages/trade/kit'

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), staleTime: 60_000, retry: false })
}

/** Renders the otpauth:// URI as a QR image (data: URL, no HTML injection, CSP-friendly). */
function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  return <img className="qr" src={q.createDataURL(5, 2)} alt="رمز QR لإضافة الحساب إلى تطبيق المصادقة" width={q.getModuleCount() * 5 + 20} />
}

const LOGIN_POINTS: [LucideIcon, string, string][] = [
  [Scale, 'مطابقة الكميات', 'من سند التحميل والعداد حتى رصيد الخزان والفاتورة.'],
  [Truck, 'أسطول جاهز للإسناد', 'وثائق الشاحنات والسائقين وموانع الإسناد في مكان واحد.'],
  [ListTodo, 'لوحة عمل لكل دور', 'ما ينتظرك اليوم، ومن عليه الخطوة التالية.'],
]

function Login() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<LoginStep | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const [showPass, setShowPass] = useState(false)

  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr('')
    try { await fn() } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  const done = async () => { await qc.invalidateQueries(); nav('/') }

  function submitPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    run(async () => { const s = await login(String(f.get('u')), String(f.get('p'))); if (s.kind === 'done') await done(); else setStep(s) })
  }
  function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const code = String(new FormData(e.currentTarget).get('code'))
    run(async () => {
      if (step?.kind === 'enroll') setCodes(await enrollMfa(step.mfaToken, code))
      else if (step?.kind === 'mfa') { await verifyMfa(step.mfaToken, code); await done() }
    })
  }
  const error = err && <div className="ds-alert tone-crit err" role="alert"><CircleX size={17} aria-hidden /><div>{err}</div></div>

  return (
    <div className="login">
      <section className="form-side">
        <div className="login-card">
          <img className="login-logo" src="/logo_full.png" alt="فيول آب" />
          {codes ? (
            <div className="form">
              <h1>احفظ رموز الاسترداد</h1>
              <div className="sub">استخدم أحدها للدخول إذا فقدت جوالك. كل رمز يعمل مرة واحدة، ولن تظهر هذه الرموز مرة أخرى.</div>
              <ol className="codes num">{codes.map(c => <li key={c}>{c}</li>)}</ol>
              <button className="btn pri lg" onClick={done}>حفظتها، تابع</button>
            </div>
          ) : !step ? (
            <form key="password" onSubmit={submitPassword}>
              <div><h1>مرحبًا بك مجددًا</h1><div className="sub">سجّل الدخول لإدارة عمليات الوقود والنقل في شركتك</div></div>
              <label className="fl" htmlFor="u">اسم المستخدم<span className="login-in"><User size={17} aria-hidden /><input id="u" name="u" autoComplete="username" required maxLength={64} /></span></label>
              <label className="fl" htmlFor="p">كلمة المرور<span className="login-in"><Lock size={17} aria-hidden /><input id="p" name="p" type={showPass ? 'text' : 'password'} autoComplete="current-password" required maxLength={128} />
                <button type="button" className="login-eye" onClick={() => setShowPass(!showPass)} aria-label={showPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{showPass ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
              {error}
              <button className="btn pri lg" disabled={busy}>{busy ? <LoaderCircle size={18} className="ds-spin" aria-hidden /> : <LogIn size={18} aria-hidden />}{busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}</button>
              <div className="login-note"><ShieldCheck size={15} aria-hidden /> اتصال مشفّر، وحسابات الإدارة محمية بالتحقق بخطوتين.</div>
            </form>
          ) : (
            <form key="code" onSubmit={submitCode}>
              <div><h1>{step.kind === 'enroll' ? 'فعّل التحقق بخطوتين' : 'التحقق بخطوتين'}</h1>
                {step.kind === 'enroll'
                  ? <div className="sub">حسابات الإدارة تتطلب تطبيق مصادقة (Google أو Microsoft Authenticator). امسح الرمز ثم أدخل الرقم الظاهر في التطبيق.</div>
                  : <div className="sub">أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادقة، أو أحد رموز الاسترداد.</div>}</div>
              {step.kind === 'enroll' && <><Qr text={step.otpauthUri} /><div className="sub">أو أدخل المفتاح يدويًا: <span className="num secret">{step.secret}</span></div></>}
              <label className="fl" htmlFor="code">رمز التحقق<span className="login-in"><KeyRound size={17} aria-hidden /><input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={20} autoFocus className="num" /></span></label>
              {error}
              <button className="btn pri lg" disabled={busy}>{busy ? 'جارٍ التحقق…' : 'تحقق'}</button>
              <button type="button" className="btn quiet" onClick={() => { setStep(null); setErr('') }}>رجوع</button>
            </form>
          )}
        </div>
        <div className="login-foot sub">© فيول آب · FULL APP</div>
      </section>
      <section className="hero-side" aria-hidden="true">
        <div className="login-hero">
          <span className="login-mark"><img src="/logo_mark.png" alt="" /></span>
          <h2>منظومة تشغيل الوقود والنقل البري</h2>
          <p>من طلب العميل إلى التعبئة والتسليم والفاتورة: كل شحنة موثقة، وكل لتر له دليل.</p>
          <ul>{LOGIN_POINTS.map(([I, t, d]) => <li key={t}><span><I size={20} /></span><div><b>{t}</b><small>{d}</small></div></li>)}</ul>
        </div>
      </section>
    </div>
  )
}

function Layout() {
  const { data: me, isError, isLoading } = useMe()
  // narrow screens: the side menu is a drawer, open only on the page where it was opened (any navigation closes it)
  const { pathname } = useLocation()
  const [menuAt, setMenuAt] = useState<string | null>(null)
  const menu = menuAt === pathname
  const [rail, setRailState] = useState(() => { try { return localStorage.getItem('fuelup:rail') === '1' } catch { return false } })
  const setRail = (v: boolean) => { setRailState(v); try { localStorage.setItem('fuelup:rail', v ? '1' : '0') } catch { /* private mode */ } }
  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuAt(null) }
    addEventListener('keydown', onKey)
    document.querySelector<HTMLElement>('#side-menu nav a')?.focus()
    return () => removeEventListener('keydown', onKey)
  }, [menu])
  if (isError) return <Navigate to="/login" replace />
  if (isLoading) return <div className="boot"><img src="/logo_mark.png" alt="" /><Spinner /></div>
  // carrier / contractor accounts get the portal only: no office shell, menu or office calls (the server refuses them anyway)
  if (me && isPortalRole(me.role)) return <Portal me={me} />
  // «وحدات النظام»: a module the company turned off leaves the menu (its pages show «غير مفعّلة», its API answers 403)
  const logi = moduleOn(me, 'logistics'), proj = moduleOn(me, 'projects'), hr = moduleOn(me, 'hr'), acct = can(me, 'Accounting') && moduleOn(me, 'accounting')
  const links: NavItem[] = [
    // «لوحة عملي»: every office account starts here (its items are filtered by permission on the server); drivers keep their own pages
    { to: '/', label: 'لوحة عملي', icon: ListTodo, group: 'يومي', show: me?.role !== 'Driver', badge: 'inbox' },
    { to: '/disruptions', label: 'مركز معالجة التعثر', icon: Siren, group: 'التشغيل', show: can(me, 'Ops') || can(me, 'Assign'), badge: 'disruptions' },
    { to: '/orders', label: 'طلبات العملاء', icon: ClipboardList, group: 'التشغيل', show: can(me, 'Ops') },
    { to: '/orders/import', label: 'استيراد الطلبات', icon: FileSpreadsheet, group: 'التشغيل', show: can(me, 'Ops') && moduleOn(me, 'orderImport') },
    { to: '/dispatch', label: 'لوحة التوزيع', icon: Workflow, group: 'التشغيل', show: can(me, 'Ops') },
    { to: '/trips', label: 'الرحلات', icon: Truck, group: 'التشغيل', show: can(me, 'Ops') },
    { to: '/sites', label: 'تشغيل المواقع', icon: Building, group: 'التشغيل', show: can(me, 'Sites') },
    { to: '/returnables', label: 'القابلة للإرجاع', icon: Boxes, group: 'التشغيل', show: can(me, 'Sites') && moduleOn(me, 'returnables') },
    { to: '/equipment', label: 'سجل المعدات', icon: Cog, group: 'التشغيل', show: can(me, 'Sites') && moduleOn(me, 'equipment') },
    { to: '/quotes', label: 'عروض الأسعار', icon: FileText, group: 'المبيعات والعقود', show: can(me, 'Sales') && logi },
    { to: '/contracts', label: 'العقود والتعرفة', icon: FileSignature, group: 'المبيعات والعقود', show: can(me, 'Sales') && (logi || proj) },
    { to: '/carriers', label: 'الناقلون', icon: Handshake, group: 'المبيعات والعقود', show: can(me, 'Sales') && logi },
    { to: '/fill-reports', label: 'تقارير التعبئة', icon: FileCheck, group: 'التوثيق والمطابقة', show: can(me, 'FillReports') },
    { to: '/loading-docs', label: 'توثيق التعبئة', icon: Camera, group: 'التوثيق والمطابقة', show: can(me, 'FillReports') },
    { to: '/fill-report', label: 'تقرير الكميات والعمليات', icon: FileChartColumn, group: 'التوثيق والمطابقة', show: can(me, 'Moves') },
    // «المشاريع»: progress certificates, change orders, contract items (contractor = Sales, reviewer = Approve)
    { to: '/projects/certificates', label: 'المستخلصات', icon: ClipboardCheck, group: 'المشاريع', show: (can(me, 'Sales') || can(me, 'Approve')) && proj },
    { to: '/projects/change-orders', label: 'أوامر التغيير', icon: GitCompareArrows, group: 'المشاريع', show: (can(me, 'Sales') || can(me, 'Approve') || can(me, 'Ops', 'Edit')) && proj },
    { to: '/contracts?type=project', label: 'عقود المشاريع وبنودها', icon: HardHat, group: 'المشاريع', show: can(me, 'Sales') && proj },
    { to: '/projects/downtime', label: 'سجل التوقف', icon: PauseCircle, group: 'المشاريع', show: (can(me, 'Sales') || can(me, 'Approve') || can(me, 'Ops')) && proj },
    { to: '/projects/cost-centers', label: 'مراكز تكلفة المشاريع', icon: Landmark, group: 'المشاريع', show: can(me, 'Costs') && proj },
    { to: '/assign', label: 'الإسناد', icon: UserRoundCheck, group: 'الأسطول والعهد', show: can(me, 'Assign') },
    // same rule as the server (DocumentService.CanSeeDates): office roles with «ملف المركبة» too, never the driver
    { to: '/documents', label: 'وثائق المركبات والسائقين', icon: IdCard, group: 'الأسطول والعهد', show: can(me, 'Documents') || can(me, 'Ops') || can(me, 'Master') || (can(me, 'VehicleFile') && me?.role !== 'Driver') },
    { to: '/meters', label: 'العدادات', icon: Gauge, group: 'الأسطول والعهد', show: can(me, 'Meters') },
    { to: '/custody', label: 'العُهد وقطع الغيار', icon: Package, group: 'الأسطول والعهد', show: can(me, 'Custody') },
    { to: '/my-custody', label: 'عهدتي', icon: PackageCheck, group: 'الأسطول والعهد', show: !!me?.driverId },
    { to: '/invoices', label: 'الفواتير', icon: ReceiptText, group: 'المالية', show: can(me, 'Costs') },
    { to: '/aging', label: 'أعمار الديون', icon: Scale, group: 'المالية', show: can(me, 'Costs') },
    { to: '/einvoicing', label: 'الفوترة الإلكترونية', icon: EInvoiceIcon, group: 'المالية', show: can(me, 'EInvoicing') },
    { to: '/allowances', label: 'ردود السائقين', icon: Wallet, group: 'المالية', show: can(me, 'Costs') && logi },
    { to: '/carrier-bills', label: 'فواتير الناقلين', icon: Receipt, group: 'المالية', show: can(me, 'Costs') && logi },
    { to: '/costs', label: 'تكاليف التشغيل', icon: CircleDollarSign, group: 'المالية', show: can(me, 'Costs') && logi },
    { to: '/profit', label: 'الربحية', icon: ChartNoAxesCombined, group: 'المالية', show: can(me, 'Costs') && logi },
    // «الموارد البشرية والرواتب» (docs/HR.md)
    { to: '/hr/employees', label: 'الموظفون', icon: UsersRound, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/hr/org', label: 'الهيكل التنظيمي', icon: FolderTree, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/hr/documents', label: 'وثائق الموظفين', icon: IdBadge, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/hr/leaves', label: 'الإجازات', icon: CalendarDays, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/hr/attendance', label: 'الحضور والدوام', icon: CalendarClock, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/hr/payroll', label: 'الرواتب', icon: Wallet, group: 'الموارد البشرية', show: hr && can(me, 'Payroll') },
    { to: '/hr/payroll/adjustments', label: 'المكافآت والخصومات والسلف', icon: HandCoins, group: 'الموارد البشرية', show: hr && can(me, 'Payroll') },
    { to: '/hr/eos', label: 'نهاية الخدمة', icon: Award, group: 'الموارد البشرية', show: hr && can(me, 'Payroll') },
    { to: '/hr/training', label: 'التدريب والتقييم', icon: GraduationCap, group: 'الموارد البشرية', show: hr && can(me, 'Hr') },
    { to: '/my-hr', label: 'خدماتي', icon: UserRound, group: 'الموارد البشرية', show: hr && me?.role !== 'Driver' },
    { to: '/accounting', label: 'لوحة المحاسبة', icon: Calculator, group: 'المحاسبة', show: acct },
    { to: '/accounting/journal', label: 'اليومية العامة', icon: BookOpen, group: 'المحاسبة', show: acct },
    { to: '/accounting/vouchers', label: 'سندات القبض والصرف', icon: ReceiptText, group: 'المحاسبة', show: acct },
    { to: '/accounting/banks', label: 'البنوك والمطابقة', icon: Landmark, group: 'المحاسبة', show: acct },
    { to: '/accounting/cheques', label: 'الشيكات', icon: FileText, group: 'المحاسبة', show: acct },
    { to: '/accounting/parties', label: 'كشوف الحسابات', icon: UsersIcon, group: 'المحاسبة', show: acct },
    { to: '/accounting/vat', label: 'ضريبة القيمة المضافة', icon: Receipt, group: 'المحاسبة', show: acct },
    { to: '/accounting/reports', label: 'التقارير المالية', icon: FileChartColumn, group: 'المحاسبة', show: acct },
    { to: '/accounting/assets', label: 'الأصول الثابتة', icon: Truck, group: 'المحاسبة', show: acct },
    { to: '/crm', label: 'علاقات العملاء', icon: Contact, group: 'التجارة واللوجستيات', show: can(me, 'Crm') && moduleOn(me, 'crm') },
    { to: '/customs', label: 'التخليص الجمركي', icon: Container, group: 'التجارة واللوجستيات', show: can(me, 'Customs') && moduleOn(me, 'customs') },
    { to: '/shipping', label: 'الشحن الدولي', icon: Ship, group: 'التجارة واللوجستيات', show: can(me, 'Shipping') && moduleOn(me, 'shipping') },
    { to: '/yards', label: 'ساحات التخزين', icon: Warehouse, group: 'التجارة واللوجستيات', show: can(me, 'Yards') && moduleOn(me, 'yards') },
    { to: '/attendance', label: 'الحضور والانصراف', icon: Clock, group: 'الموارد', show: true },
    { to: '/dashboard', label: 'لوحة التحكم', icon: ChartColumn, group: 'التقارير', show: can(me, 'Ops') },
    { to: '/reports/waiting', label: 'الانتظار عند البوابات', icon: Timer, group: 'التقارير', show: can(me, 'Ops') && logi },
    { to: '/master', label: 'البيانات الأساسية', icon: Database, group: 'الإدارة', show: can(me, 'Master') },
    { to: '/users', label: 'المستخدمون والصلاحيات', icon: UsersIcon, group: 'الإدارة', show: can(me, 'Users') },
    { to: '/admin/modules', label: 'وحدات النظام', icon: LayoutGrid, group: 'الإدارة', show: can(me, 'Users') },
    { to: '/security', label: 'الأمان والجلسات', icon: ShieldCheck, group: 'الإدارة', show: true },
  ]
  const shown = links.filter(l => l.show)
  const ctx = shown.filter(l => l.to === '/' ? pathname === '/' : pathname === l.to || pathname.startsWith(l.to + '/')).sort((a, b) => b.to.length - a.to.length)[0]
  return (
    <div className={`app${rail ? ' rail' : ''}`}>
      <Sidebar links={shown} open={menu} onNavigate={() => setMenuAt(null)} rail={rail} setRail={setRail} />
      {menu && <div className="side-backdrop" onClick={() => setMenuAt(null)} aria-hidden="true" />}
      <div className="shell">
        <Topbar me={me} menu={menu} onMenu={() => setMenuAt(menu ? null : pathname)} context={{ group: ctx?.group, label: ctx?.label }} />
        <main className="main">
          <Routes>
            {/* office accounts start on «لوحة عملي»; a driver starts on the first page his sections open (custody, attendance…).
                Old dashboard links (/?from=…&to=…) still open the dashboard. */}
            <Route path="/" element={<Home driver={me?.role === 'Driver'} fallback={shown.find(l => !['/', '/dashboard', '/attendance', '/my-custody', '/security'].includes(l.to))?.to ?? (me?.driverId ? '/my-custody' : '/attendance')} />} />
            <Route path="/dashboard" element={can(me, 'Ops') ? <Dashboard /> : <Navigate to="/" replace />} />
            <Route path="/trips" element={<Trips />} />
            <Route path="/trips/:id" element={<TripPage />} />
            <Route path="/reports/waiting" element={can(me, 'Ops') ? <Gate me={me} module="logistics"><WaitingReport /></Gate> : <Navigate to="/" replace />} />
            <Route path="/fill-report" element={<FillReport />} />
            <Route path="/security" element={<Security />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/fill-reports" element={<FillReports />} />
            <Route path="/fill-reports/:id" element={<FillReports />} />
            <Route path="/loading-docs" element={<LoadingDocs />} />
            <Route path="/loading-docs/:id" element={<LoadingDocs />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/orders/import" element={<Gate me={me} module="orderImport"><OrderImport me={me} /></Gate>} />
            <Route path="/orders/import/:id" element={<Gate me={me} module="orderImport"><OrderImportBatch me={me} /></Gate>} />
            <Route path="/orders/:id" element={<OrderHub />} />
            <Route path="/orders/:id/reconciliation" element={<Reconciliation />} />
            <Route path="/dispatch" element={<Dispatch />} />
            <Route path="/disruptions" element={<Disruptions />} />
            <Route path="/sites" element={<SitesList />} />
            <Route path="/sites/:id" element={<SiteOps />} />
            <Route path="/returnables" element={<Gate me={me} module="returnables"><Returnables me={me} /></Gate>} />
            <Route path="/returnables/labels" element={<Gate me={me} module="returnables"><ReturnableLabels /></Gate>} />
            <Route path="/equipment" element={<Gate me={me} module="equipment"><EquipmentList me={me} /></Gate>} />
            <Route path="/equipment/labels" element={<Gate me={me} module="equipment"><EquipmentLabels /></Gate>} />
            <Route path="/equipment/:id" element={<Gate me={me} module="equipment"><EquipmentView /></Gate>} />
            <Route path="/accounting" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctHome /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/journal" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctJournal /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/journal/new" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><JournalForm /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/journal/:id" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><JournalView /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/journal/:id/edit" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><JournalForm /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/accounts" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctAccounts /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/reports" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctReports /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/parties" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctParties /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/notes" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctNotes /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/notes/:id" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><NoteView /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/credit" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctCredit /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/payroll-events" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctPayroll /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/trade-events" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctTradeEvents /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/vouchers" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctVouchers /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/vouchers/:id" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><VoucherView /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/banks" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctBanks /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/reconciliation" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctReconciliation /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/cheques" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctCheques /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/cash-custody" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctCashCustody /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/facilities" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctFacilities /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/vat" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctVat /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/assets" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctAssets /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/budgets" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctBudgets /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/overhead" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctOverhead /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/currencies" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctCurrencies /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/posting" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctPosting /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/periods" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctPeriods /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/mappings" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctMappings /></Gate> : <Navigate to="/" replace />} />
            <Route path="/accounting/opening" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctOpening /></Gate> : <Navigate to="/" replace />} />
            <Route path="/admin/modules" element={<Modules />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/documents/:id" element={<DocumentView />} />
            <Route path="/assign" element={<Assignments />} />
            <Route path="/meters" element={<Meters />} />
            <Route path="/master" element={<MasterData />} />
            <Route path="/drivers/:id" element={<DriverFile />} />
            <Route path="/users" element={<Users />} />
            <Route path="/custody" element={<Custody />} />
            <Route path="/custody/part/:id" element={<PartView />} />
            <Route path="/custody/truck/:id" element={<TruckFile />} />
            <Route path="/custody/labels" element={<PartLabels />} />
            <Route path="/my-custody" element={<MyCustody />} />
            <Route path="/projects/certificates" element={<Gate me={me} module="projects"><CertificatesList /></Gate>} />
            <Route path="/projects/certificates/:id" element={<Gate me={me} module="projects"><CertificateView /></Gate>} />
            <Route path="/projects/change-orders" element={<Gate me={me} module="projects"><ChangeOrdersList /></Gate>} />
            <Route path="/projects/change-orders/new" element={<Gate me={me} module="projects"><ChangeOrderForm /></Gate>} />
            <Route path="/projects/change-orders/:id" element={<Gate me={me} module="projects"><ChangeOrderView /></Gate>} />
            {/* one contract page for sales and project contracts: the old project URLs redirect to it */}
            <Route path="/projects/contracts" element={<Navigate to="/contracts?type=project" replace />} />
            <Route path="/projects/contracts/:id/items" element={<ToContractItems />} />
            <Route path="/projects/downtime" element={<Gate me={me} module="projects"><Downtime /></Gate>} />
            <Route path="/projects/cost-centers" element={<Gate me={me} module="projects"><CostCenters /></Gate>} />
            <Route path="/projects/cost-centers/:id" element={<Gate me={me} module="projects"><CostCenterView /></Gate>} />
            <Route path="/quotes" element={<Gate me={me} module="logistics"><Quotes /></Gate>} />
            <Route path="/quotes/new" element={<Gate me={me} module="logistics"><QuoteNew /></Gate>} />
            <Route path="/quotes/:id" element={<Gate me={me} module="logistics"><QuoteView /></Gate>} />
            <Route path="/quotes/:id/edit" element={<Gate me={me} module="logistics"><QuoteNew /></Gate>} />
            <Route path="/contracts" element={<Gate me={me} module={['logistics', 'projects']}><Contracts /></Gate>} />
            <Route path="/contracts/:id" element={<Gate me={me} module={['logistics', 'projects']}><ContractView /></Gate>} />
            <Route path="/invoices" element={<Invoices />} />
            <Route path="/invoices/:id" element={<InvoiceView />} />
            <Route path="/aging" element={<AgingPage />} />
            <Route path="/einvoicing" element={can(me, 'EInvoicing') ? <EInvoicingMonitor /> : <Navigate to="/" replace />} />
            <Route path="/einvoicing/settings" element={can(me, 'EInvoicing') ? <EInvoicingSettings /> : <Navigate to="/" replace />} />
            <Route path="/carriers" element={<Gate me={me} module="logistics"><Carriers /></Gate>} />
            <Route path="/allowances" element={<Gate me={me} module="logistics"><Allowances /></Gate>} />
            <Route path="/carrier-bills" element={<Gate me={me} module="logistics"><CarrierBills /></Gate>} />
            <Route path="/costs" element={<Gate me={me} module="logistics"><Costs /></Gate>} />
            <Route path="/profit" element={<Gate me={me} module="logistics"><Profit /></Gate>} />
            <Route path="/hr/employees" element={<Gate me={me} module="hr"><Employees me={me} /></Gate>} />
            <Route path="/hr/employees/:id" element={<Gate me={me} module="hr"><EmployeeFile me={me} /></Gate>} />
            <Route path="/hr/org" element={<Gate me={me} module="hr"><Org me={me} /></Gate>} />
            <Route path="/hr/documents" element={<Gate me={me} module="hr"><HrDocuments /></Gate>} />
            <Route path="/hr/leaves" element={<Gate me={me} module="hr"><Leaves me={me} /></Gate>} />
            <Route path="/hr/attendance" element={<Gate me={me} module="hr"><HrAttendance me={me} /></Gate>} />
            <Route path="/hr/payroll" element={<Gate me={me} module="hr"><PayrollRuns me={me} /></Gate>} />
            <Route path="/hr/payroll/adjustments" element={<Gate me={me} module="hr"><PayrollAdjustments me={me} /></Gate>} />
            <Route path="/hr/payroll/settings" element={<Gate me={me} module="hr"><PayrollSettings me={me} /></Gate>} />
            <Route path="/hr/payroll/:id" element={<Gate me={me} module="hr"><PayrollRun me={me} /></Gate>} />
            <Route path="/hr/eos" element={<Gate me={me} module="hr"><Eos me={me} /></Gate>} />
            <Route path="/hr/training" element={<Gate me={me} module="hr"><Training me={me} /></Gate>} />
            <Route path="/my-hr" element={<Gate me={me} module="hr"><MyHr /></Gate>} />
            <Route path="/crm/*" element={<Gate me={me} module="crm"><Crm me={me} /></Gate>} />
            <Route path="/customs/*" element={<Gate me={me} module="customs"><Customs me={me} /></Gate>} />
            <Route path="/shipping/*" element={<Gate me={me} module="shipping"><Shipping me={me} /></Gate>} />
            <Route path="/yards/*" element={<Gate me={me} module="yards"><Yards me={me} /></Gate>} />
            <Route path="/trade/invoices/:id" element={<Gate me={me} module={['customs', 'shipping', 'yards', 'crm']}><TradeInvoiceView /></Gate>} />
          </Routes>
        </main>
      </div>
      <Palette pages={shown} />
    </div>
  )
}

function Home({ driver, fallback }: { driver: boolean; fallback: string }) {
  const [params] = useSearchParams()
  if (params.has('from') || params.has('to')) return <Navigate to={`/dashboard?${params}`} replace />
  return driver ? <Navigate to={fallback} replace /> : <WorkBoard />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/*" element={<Layout />} />
    </Routes>
  )
}

/** Old project-contract URL → the items tab of the one contract page. */
function ToContractItems() {
  const { id = '' } = useParams()
  return <Navigate to={`/contracts/${id}?tab=items`} replace />
}
