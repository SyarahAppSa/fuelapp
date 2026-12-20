using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace FuelUp.Zatca;

/// <summary>A message of the platform's validation results (info / warning / error).</summary>
public sealed record ZMessage(string Type, string? Code, string? Category, string? Message, string? Status);

/// <summary>
/// One answer of the Fatoora API, kept whole for the record: HTTP status, the raw JSON body (never contains our secrets), the parsed status
/// fields and messages. <see cref="Transport"/> is set when no answer arrived (timeout, connection lost): the outcome is then unknown.
/// </summary>
public sealed class FatooraResponse
{
    public int Http { get; init; }
    public string Body { get; init; } = "";
    public string? Transport { get; init; }
    public JsonNode? Json { get; init; }
    public List<ZMessage> Messages { get; init; } = [];
    public string? ValidationStatus => Json?["validationResults"]?["status"]?.GetValue<string>();
    public string? ClearanceStatus => Str("clearanceStatus");
    public string? ReportingStatus => Str("reportingStatus");
    public string? ClearedInvoice => Str("clearedInvoice");
    public string? BinarySecurityToken => Str("binarySecurityToken");
    public string? Secret => Str("secret");
    public string? RequestId => Json?["requestID"]?.ToString();
    public string? Disposition => Str("dispositionMessage");
    public bool Unknown => Transport != null || Http >= 500 || Http == 429;
    public IEnumerable<ZMessage> Errors => Messages.Where(m => m.Type == "ERROR");
    public IEnumerable<ZMessage> Warnings => Messages.Where(m => m.Type == "WARNING");

    private string? Str(string k) => Json is JsonObject o && o.TryGetPropertyValue(k, out var v) && v is JsonValue jv && jv.TryGetValue<string>(out var s) ? s : null;

    /// <summary>The body without the CSID secret and token (for storage and display).</summary>
    public string Redacted()
    {
        if (Json is not JsonObject o) return Body.Length > 20000 ? Body[..20000] : Body;
        var c = JsonNode.Parse(o.ToJsonString())!.AsObject();
        if (c.ContainsKey("secret")) c["secret"] = "***";
        if (c.ContainsKey("binarySecurityToken")) c["binarySecurityToken"] = "(certificate)";
        if (c.ContainsKey("clearedInvoice")) c["clearedInvoice"] = "(stored separately)";
        return c.ToJsonString();
    }

    public string Summary()
    {
        if (Transport != null) return Transport;
        var parts = new List<string>();
        foreach (var m in Errors.Take(5)) parts.Add($"{m.Code}: {m.Message}");
        if (parts.Count == 0 && Http >= 400) parts.Add($"HTTP {Http}: {(Body.Length > 300 ? Body[..300] : Body)}");
        return string.Join(" | ", parts);
    }
}

/// <summary>
/// The Fatoora API (Accept-Version V2): compliance CSID (OTP), compliance checks, production CSID, clearance and reporting.
/// Credentials are the CSID token and secret in HTTP Basic; they are never logged.
/// </summary>
public sealed class FatooraClient(HttpClient http)
{
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    public Task<FatooraResponse> ComplianceCsidAsync(ZatcaEnvironment env, string csrApiValue, string otp, CancellationToken ct) =>
        SendAsync(env, "/compliance", new { csr = csrApiValue }, null, ct, ("OTP", otp));

    public Task<FatooraResponse> ComplianceInvoiceAsync(ZatcaEnvironment env, (string Token, string Secret) cred, string hash, Guid uuid, string xml, CancellationToken ct) =>
        SendAsync(env, "/compliance/invoices", Body(hash, uuid, xml), cred, ct);

    public Task<FatooraResponse> ProductionCsidAsync(ZatcaEnvironment env, (string Token, string Secret) complianceCred, string requestId, CancellationToken ct) =>
        SendAsync(env, "/production/csids", new { compliance_request_id = requestId }, complianceCred, ct);

    public Task<FatooraResponse> ClearanceAsync(ZatcaEnvironment env, (string Token, string Secret) cred, string hash, Guid uuid, string xml, CancellationToken ct) =>
        SendAsync(env, "/invoices/clearance/single", Body(hash, uuid, xml), cred, ct, ("Clearance-Status", "1"));

    public Task<FatooraResponse> ReportingAsync(ZatcaEnvironment env, (string Token, string Secret) cred, string hash, Guid uuid, string xml, CancellationToken ct) =>
        SendAsync(env, "/invoices/reporting/single", Body(hash, uuid, xml), cred, ct, ("Clearance-Status", "0"));

    private static object Body(string hash, Guid uuid, string xml) => new { invoiceHash = hash, uuid = uuid.ToString(), invoice = Convert.ToBase64String(Encoding.UTF8.GetBytes(xml)) };

    private async Task<FatooraResponse> SendAsync(ZatcaEnvironment env, string path, object body, (string Token, string Secret)? cred, CancellationToken ct, params (string K, string V)[] headers)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, ZatcaEnvironments.BaseUrl(env) + path) { Content = JsonContent.Create(body) };
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Headers.Add("Accept-Version", "V2");
        req.Headers.Add("Accept-Language", "en");
        foreach (var (k, v) in headers) req.Headers.Add(k, v);
        if (cred is { } c) req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes($"{c.Token}:{c.Secret}")));
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(Timeout);
        HttpResponseMessage res;
        try { res = await http.SendAsync(req, cts.Token); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            return new FatooraResponse { Transport = e is TaskCanceledException ? "انتهت مهلة الاتصال بمنصة فاتورة" : "تعذّر الاتصال بمنصة فاتورة: " + e.Message };
        }
        using (res)
        {
            var text = await res.Content.ReadAsStringAsync(ct);
            JsonNode? json = null;
            try { json = text.Length > 0 && (text[0] == '{' || text[0] == '[') ? JsonNode.Parse(text) : null; } catch (JsonException) { }
            return new FatooraResponse { Http = (int)res.StatusCode, Body = text, Json = json, Messages = Parse(json) };
        }
    }

    private static List<ZMessage> Parse(JsonNode? json)
    {
        var list = new List<ZMessage>();
        var v = json?["validationResults"];
        void Add(string key, string type)
        {
            if (v?[key] is JsonArray a)
                foreach (var m in a)
                    list.Add(new ZMessage(type, m?["code"]?.ToString(), m?["category"]?.ToString(), m?["message"]?.ToString(), m?["status"]?.ToString()));
        }
        Add("infoMessages", "INFO"); Add("warningMessages", "WARNING"); Add("errorMessages", "ERROR");
        // CSID and some 4xx answers carry a top-level errors array
        if (json?["errors"] is JsonArray errs)
            foreach (var e in errs)
                list.Add(e is JsonValue ev ? new ZMessage("ERROR", null, null, ev.ToString(), null)
                    : new ZMessage("ERROR", e?["code"]?.ToString(), e?["category"]?.ToString(), e?["message"]?.ToString(), null));
        if (json?["code"] is { } code && json?["message"] is { } msg) list.Add(new ZMessage("ERROR", code.ToString(), null, msg.ToString(), null));
        return list;
    }
}
