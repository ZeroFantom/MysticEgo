using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Models.Autorization.Attributes;
using Models.Commands;

/// <summary>Сверяет фактические HTTP-операции с явным каталогом. Классификация
/// используется только для ревью и не даёт разрешений на вызовы через MCP.</summary>
internal static class AuthEndpointInventory
{
    private sealed record Operation(string Method, string Template, string Handler, string Auth, string Rate)
    {
        internal string Key => Method + " " + Template;
    }

    private sealed record Entry(string Id, string Profile, Operation Operation);
    private const string Header = "id\tprofile\tclassification\treason\tmethod\ttemplate\thandler\tauth_metadata\trate_limit";

    internal static async Task Run()
    {
        foreach (var extended in new[] { false, true })
        {
            var count = await AuthEndpointInventoryHost.CaptureAsync(extended);
            Console.WriteLine($"Auth {(extended ? "extended" : "base")}: {count} registered HTTP operations matched");
        }
    }

    private static Entry[] ReadCatalog()
    {
        using var resource = typeof(AuthEndpointInventory).Assembly.GetManifestResourceStream("AuthSmoke.Endpoints.v1")
            ?? throw new InvalidDataException("Missing Auth endpoint catalog v1");
        using var reader = new StreamReader(resource);
        if (reader.ReadLine() != Header) throw new InvalidDataException("Invalid Auth endpoint catalog header");
        var entries = new List<Entry>();
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (reader.ReadLine() is { } line)
        {
            var fields = line.Split('\t');
            if (fields.Length != 9 || fields.Any(s => s.Length == 0 || s != s.Trim()) ||
                !fields[0].StartsWith("auth.", StringComparison.Ordinal) || !ids.Add(fields[0]) ||
                fields[1] is not ("both" or "extended") || !Classified(fields[2], fields[3]))
                throw new InvalidDataException($"Invalid or unclassified Auth catalog row {entries.Count + 2}");
            var operation = new Operation(fields[4], fields[5], fields[6], fields[7], fields[8]);
            if (!keys.Add(operation.Key)) throw new InvalidDataException($"Duplicate catalog operation {operation.Key}");
            entries.Add(new Entry(fields[0], fields[1], operation));
        }
        if (entries.Count == 0) throw new InvalidDataException("Empty Auth endpoint catalog");
        return entries.ToArray();
    }

    private static bool Classified(string classification, string reason) => classification switch
    {
        "user-flow" => reason is "account" or "identity" or "operator" or "device",
        "internal" => reason is "peer" or "transport" or "callback",
        _ => false
    };

    private static IEnumerable<Operation> Expand(Endpoint endpoint)
    {
        if (endpoint is not RouteEndpoint route || string.IsNullOrEmpty(route.RoutePattern.RawText))
            throw new InvalidDataException("Unknown endpoint type or empty route template requires review");
        var template = route.RoutePattern.RawText;
        if (!template.StartsWith('/')) template = "/" + template;
        var md = endpoint.Metadata;
        var action = md.GetMetadata<ControllerActionDescriptor>();
        var handler = action is null ? "minimal" : $"{action.ControllerName}.{action.ActionName}";
        var auth = new List<string>();
        if (md.GetMetadata<IAllowAnonymous>() is not null) auth.Add("allow-anonymous");
        foreach (var rule in md.GetOrderedMetadata<IAuthorizeData>())
        {
            auth.Add(rule.Policy is null && rule.Roles is null && rule.AuthenticationSchemes is null
                ? "authorize" : $"authorize({rule.Policy}|{rule.Roles}|{rule.AuthenticationSchemes})");
        }
        if (md.GetMetadata<AuthorizationPolicy>() is not null)
            throw new InvalidDataException($"Inline authorization policy requires review: {template}");
        if (md.GetMetadata<SkipPermissionAttribute>() is not null) auth.Add("skip-permission");
        if (md.GetMetadata<SkipToolAttribute>() is not null) auth.Add("skip-tool");
        if (action is not null && !action.ControllerTypeInfo.IsDefined(typeof(ApiControllerAttribute), true))
            auth.Add("non-api-controller");
        var rate = md.GetMetadata<DisableRateLimitingAttribute>() is not null ? "disabled" :
            md.GetMetadata<EnableRateLimitingAttribute>() is { } limit ? limit.PolicyName ?? "inline" : "-";
        var methods = md.GetMetadata<IHttpMethodMetadata>()?.HttpMethods;
        foreach (var method in methods is { Count: > 0 } ? methods : ["*"])
            yield return new Operation(method, template, handler, auth.Count == 0 ? "-" : string.Join('+', auth), rate);
    }

    private static List<string> Compare(Entry[] expected, IEnumerable<Endpoint> endpoints)
    {
        var errors = new List<string>();
        var pending = expected.ToDictionary(e => e.Operation.Key, StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var actual in endpoints.SelectMany(Expand))
        {
            if (!seen.Add(actual.Key)) errors.Add($"duplicate {actual.Key}");
            else if (!pending.Remove(actual.Key, out var entry)) errors.Add($"unclassified {actual.Key}");
            else if (actual != entry.Operation)
                errors.Add($"changed {entry.Id}: expected {entry.Operation}, found {actual}");
        }
        foreach (var entry in pending.Values)
            errors.Add($"missing {entry.Operation.Key} ({entry.Id})");
        return errors;
    }

    internal static Dictionary<string, string> Verify(Endpoint[] endpoints, bool extended)
    {
        var expected = ReadCatalog().Where(e => extended || e.Profile == "both").ToArray();
        var errors = Compare(expected, endpoints);
        if (errors.Count != 0) throw new InvalidDataException(string.Join(Environment.NewLine, errors));
        if (!extended) VerifyDriftDetection(expected, endpoints);
        return expected.ToDictionary(e => e.Id, e => e.Operation.Template);
    }

    /// <summary>Изменения живут только в копиях списка. Исходные маршруты остаются неизменными.</summary>
    private static void VerifyDriftDetection(Entry[] expected, Endpoint[] endpoints)
    {
        void Expect(IEnumerable<Endpoint> sample, string message)
        {
            if (!Compare(expected, sample).Any(error => error.StartsWith(message, StringComparison.Ordinal)))
                throw new InvalidOperationException($"Auth inventory missed drift: {message}");
        }
        var health = endpoints.Single(e => Expand(e).Any(o => o.Key == "GET /health"));
        var extra = new RouteEndpointBuilder(_ => Task.CompletedTask, RoutePatternFactory.Parse("/inventory/{id:int}"), 0);
        extra.Metadata.Add(new HttpMethodMetadata(["GET", "DELETE"]));
        Expect(endpoints.Append(extra.Build()), "unclassified DELETE /inventory/{id:int}");
        Expect(endpoints.Where(e => e != health), "missing GET /health");
        Expect(endpoints.Append(health), "duplicate GET /health");
        var changed = new RouteEndpointBuilder(_ => Task.CompletedTask, RoutePatternFactory.Parse("/health"), 0);
        changed.Metadata.Add(new HttpMethodMetadata(["GET"]));
        changed.Metadata.Add(new AllowAnonymousAttribute());
        Expect(endpoints.Where(e => e != health).Append(changed.Build()), "changed auth.health");
    }
}
