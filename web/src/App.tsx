import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import qrcode from 'qrcode-generator'
import {
  CircleX, Eye, EyeOff, KeyRound, ListTodo, LoaderCircle,
  Lock, LogIn, Scale, ShieldCheck, Truck, User, type LucideIcon,
} from 'lucide-react'
import { api, can, enrollMfa, login, verifyMfa, type LoginStep, type Me } from './api'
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
import Bi from './pages/Bi'
import { ModuleHomeRoute, pushRecent, useFavorites } from './modhome'
import { modDef, screenOfPath, visibleScreens } from './screens'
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
import { AcctInventoryEvents, AcctTradeEvents } from './pages/AcctModuleEvents'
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
import { AdjustmentView, AdjustmentsPage, IssueView, IssuesPage, ItemView, ItemsPage, StockPage, StocktakeView, StocktakesPage, TransferView, TransfersPage, WarehousesPage } from './purchasing/Inventory'
import { LandedCostsPage, MatchesPage, OrderView, OrdersPage, ReceiptView, ReceiptsPage, RequestView, RequestsPage, ReturnsPage, RfqView, RfqsPage, SuppliersPage } from './purchasing/Purchasing'
import { WsCustomerView, WsCustomersPage, WsJobView, WsJobsPage, WsReportsPage, WsSetupPage } from './purchasing/Workshop'
import { MaintenanceCosts, PlansPage, VehicleHistory, WorkOrderView, WorkOrdersPage } from './purchasing/Maintenance'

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
  const { pathname, search } = useLocation()
  const [menuAt, setMenuAt] = useState<string | null>(null)
  const menu = menuAt === pathname
  const visible = useMemo(() => visibleScreens(me), [me])
  const favs = useFavorites(me)
  const here = screenOfPath(pathname, search, visible)
  useEffect(() => { if (here) pushRecent(me, here.id) }, [here?.id, me]) // eslint-disable-line react-hooks/exhaustive-deps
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
  // the side menu, the search and the module home pages all come from the screen registry (screens.ts): a module the company turned off
  // leaves the menu (its pages show «غير مفعّلة», its API answers 403), and a screen shows only to the sections that open it
  const shown: NavItem[] = visible.filter(s => s.nav).map(s => ({ id: s.id, to: s.to, label: s.navLabel ?? s.title, icon: s.icon, group: s.nav!, show: true, badge: s.badge }))
  const favLinks: NavItem[] = favs.screens.map(s => ({ id: s.id, to: s.to, label: s.title, icon: s.icon, group: 'المفضلة', show: true, fav: true }))
  return (
    <div className={`app${rail ? ' rail' : ''}`}>
      <Sidebar links={[...shown, ...favLinks]} open={menu} onNavigate={() => setMenuAt(null)} rail={rail} setRail={setRail} />
      {menu && <div className="side-backdrop" onClick={() => setMenuAt(null)} aria-hidden="true" />}
      <div className="shell">
        <Topbar me={me} menu={menu} onMenu={() => setMenuAt(menu ? null : pathname)} context={{ group: here ? (here.group === 'home' ? here.nav : modDef(here.mod)?.title) : undefined, label: here?.title, screen: here?.id }} />
        <main className="main">
          <Routes>
            {/* office accounts start on «لوحة عملي»; a driver starts on the first page his sections open (custody, attendance…).
                Old dashboard links (/?from=…&to=…) still open the dashboard. */}
            <Route path="/" element={<Home driver={me?.role === 'Driver'} fallback={shown.find(l => !['/', '/dashboard', '/attendance', '/my-custody', '/security'].includes(l.to) && !l.to.startsWith('/m/'))?.to ?? (me?.driverId ? '/my-custody' : '/attendance')} />} />
            <Route path="/m/:mod" element={<ModuleHomeRoute me={me} />} />
            <Route path="/bi" element={me?.role === 'Driver' ? <Navigate to="/" replace /> : <Bi me={me} />} />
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
            <Route path="/accounting/inventory-events" element={can(me, 'Accounting') ? <Gate me={me} module="accounting"><AcctInventoryEvents /></Gate> : <Navigate to="/" replace />} />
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
            <Route path="/purchasing/requests" element={<Gate me={me} module="purchasing"><RequestsPage /></Gate>} />
            <Route path="/purchasing/requests/:id" element={<Gate me={me} module="purchasing"><RequestView /></Gate>} />
            <Route path="/purchasing/rfqs" element={<Gate me={me} module="purchasing"><RfqsPage /></Gate>} />
            <Route path="/purchasing/rfqs/:id" element={<Gate me={me} module="purchasing"><RfqView /></Gate>} />
            <Route path="/purchasing/orders" element={<Gate me={me} module="purchasing"><OrdersPage /></Gate>} />
            <Route path="/purchasing/orders/:id" element={<Gate me={me} module="purchasing"><OrderView /></Gate>} />
            <Route path="/purchasing/receipts" element={<Gate me={me} module="purchasing"><ReceiptsPage /></Gate>} />
            <Route path="/purchasing/receipts/:id" element={<Gate me={me} module="purchasing"><ReceiptView /></Gate>} />
            <Route path="/purchasing/returns" element={<Gate me={me} module="purchasing"><ReturnsPage /></Gate>} />
            <Route path="/purchasing/landed-costs" element={<Gate me={me} module="purchasing"><LandedCostsPage /></Gate>} />
            <Route path="/purchasing/matches" element={<Gate me={me} module="purchasing"><MatchesPage /></Gate>} />
            <Route path="/purchasing/suppliers" element={<Gate me={me} module="purchasing"><SuppliersPage /></Gate>} />
            <Route path="/inventory/items" element={<Gate me={me} module={['warehouses', 'purchasing']}><ItemsPage /></Gate>} />
            <Route path="/inventory/items/:id" element={<Gate me={me} module={['warehouses', 'purchasing']}><ItemView /></Gate>} />
            <Route path="/inventory/stock" element={<Gate me={me} module="warehouses"><StockPage /></Gate>} />
            <Route path="/inventory/issues" element={<Gate me={me} module="warehouses"><IssuesPage /></Gate>} />
            <Route path="/inventory/issues/:id" element={<Gate me={me} module="warehouses"><IssueView /></Gate>} />
            <Route path="/inventory/transfers" element={<Gate me={me} module="warehouses"><TransfersPage /></Gate>} />
            <Route path="/inventory/transfers/:id" element={<Gate me={me} module="warehouses"><TransferView /></Gate>} />
            <Route path="/inventory/adjustments" element={<Gate me={me} module="warehouses"><AdjustmentsPage /></Gate>} />
            <Route path="/inventory/adjustments/:id" element={<Gate me={me} module="warehouses"><AdjustmentView /></Gate>} />
            <Route path="/inventory/stocktakes" element={<Gate me={me} module="warehouses"><StocktakesPage /></Gate>} />
            <Route path="/inventory/stocktakes/:id" element={<Gate me={me} module="warehouses"><StocktakeView /></Gate>} />
            <Route path="/inventory/warehouses" element={<Gate me={me} module="warehouses"><WarehousesPage /></Gate>} />
            <Route path="/maintenance/work-orders" element={<Gate me={me} module="maintenance"><WorkOrdersPage /></Gate>} />
            <Route path="/maintenance/work-orders/:id" element={<Gate me={me} module="maintenance"><WorkOrderView /></Gate>} />
            <Route path="/maintenance/plans" element={<Gate me={me} module="maintenance"><PlansPage /></Gate>} />
            <Route path="/maintenance/costs" element={<Gate me={me} module="maintenance"><MaintenanceCosts /></Gate>} />
            <Route path="/workshop/jobs" element={<Gate me={me} module="workshop"><WsJobsPage /></Gate>} />
            <Route path="/workshop/jobs/:id" element={<Gate me={me} module="workshop"><WsJobView /></Gate>} />
            <Route path="/workshop/customers" element={<Gate me={me} module="workshop"><WsCustomersPage /></Gate>} />
            <Route path="/workshop/customers/:id" element={<Gate me={me} module="workshop"><WsCustomerView /></Gate>} />
            <Route path="/workshop/reports" element={<Gate me={me} module="workshop"><WsReportsPage /></Gate>} />
            <Route path="/workshop/setup" element={<Gate me={me} module="workshop"><WsSetupPage /></Gate>} />
            <Route path="/maintenance/vehicles/:id" element={<Gate me={me} module="maintenance"><VehicleHistory /></Gate>} />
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
      <Palette screens={visible} me={me} />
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
