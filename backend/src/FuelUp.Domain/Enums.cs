namespace FuelUp.Domain;

/// <summary>Where fuel is loaded: a fuel station, the Maysan yard, or Aramco.</summary>
public enum StationType { Station = 0, MaysanYard = 1, Aramco = 2 }

public enum DriverType { Aramco = 0, SmallTruck = 1 }

public enum TripStatus
{
    WaitingLoad = 0,
    Loaded = 1,
    EnRoute = 2,
    Arrived = 3,
    Unloading = 4,
    AwaitingApproval = 5,
    Approved = 6,
    UnderReview = 7,
    Cancelled = 8,
}

public enum ApprovalState { Pending = 0, Approved = 1, Rejected = 2 }

public enum AckState { Pending = 0, Confirmed = 1, Disputed = 2 }

/// <summary>Permission sections, identical to the current FuelUp build.</summary>
public enum Section
{
    Ops, Moves, Approve, Assign, Meters, Tracking, Custody, VehicleFile, Costs, Master, Users, Driver, Export, Attendance, FillReports, Documents,
    /// <summary>«المواقع والخزانات»: customer site tanks and their ledger (receipt, issue, transfer, count).</summary>
    Sites,
    /// <summary>«المبيعات والعقود»: carriers, contracts, tariffs and quotes.</summary>
    Sales,
    // «المشتريات والمستودعات» + «الصيانة» (docs/PURCHASING.md): separate levels for each step of the cycle
    /// <summary>«طلبات الشراء»: raise and follow purchase requisitions.</summary>
    PurchaseRequest,
    /// <summary>«اعتماد المشتريات»: approve requisitions and purchase orders (never one's own).</summary>
    PurchaseApprove,
    /// <summary>«المشتريات»: suppliers, RFQs, quotations, purchase orders, landed costs, 3-way match.</summary>
    Purchasing,
    /// <summary>«استلام البضاعة»: goods receipts and purchase returns.</summary>
    Receiving,
    /// <summary>«المستودعات» (أمين المستودع): items, warehouses, issues, transfers, stocktake counts.</summary>
    Warehouses,
    /// <summary>«اعتماد التسويات»: approve stock adjustments and stocktakes.</summary>
    StockApprove,
    /// <summary>«الصيانة»: preventive plans and the workshop's job cards.</summary>
    Maintenance,
}

public enum PermissionLevel { None = 0, View = 1, Edit = 2 }

/// <summary>
/// Carrier, Contractor and Consultant are external portal users: no office section at all; they see only /api/portal, scoped to their carrier,
/// their sites or (Consultant «استشاري») their project contracts.
/// </summary>
public enum Role { Admin, OpsSupervisor, Storekeeper, Driver, Viewer, Custom, Carrier, Contractor, Consultant }

public enum PartStatus { Stock, Issued, Installed, Repair, ReturnedToSupplier, Damaged, Lost, Scrapped }

public enum PartTracking { Individual, Quantity }

/// <summary>Driver's fill report: Draft while documenting, Submitted when complete and consistent, NeedsReview when something
/// needs a human look (partial/failed unloading, invalid or out-of-tolerance reading), Returned to the driver, Approved.</summary>
public enum FillReportStatus { Draft, Submitted, NeedsReview, Returned, Approved }
public enum UnloadOutcome { Full, Partial, Failed }

/// <summary>«طلب العميل»: transport only, or transport and supply of the fuel.</summary>
public enum OrderType { Transport, TransportAndSupply }
public enum OrderPriority { Scheduled, Urgent }
/// <summary>New → Planned → InProgress → Delivered are derived from the order's trips; Closed and Cancelled are set by a person with a reason.</summary>
public enum OrderStatus { New, Planned, InProgress, Delivered, Closed, Cancelled }

/// <summary>Operating state of a truck. Suspended (موقوفة) and OutOfService (خارج الخدمة) refuse any dispatch or assignment; set with a reason (audited).</summary>
public enum VehicleStatus { Active, Suspended, OutOfService }
