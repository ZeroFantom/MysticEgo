using System.Reflection;
using System.Xml;
using System.Xml.Linq;

namespace Models.Commands;

/// <summary>Читает XML-комментарии сборки по идентификаторам членов, сформированным компилятором C#.</summary>
public sealed class XmlDocSummaryReader
{
    private readonly Dictionary<string, string> _summaries = new(StringComparer.Ordinal);
    private readonly Dictionary<(string MemberId, string Parameter), string> _parameters = new();

    private XmlDocSummaryReader() { }

    /// <summary>Открывает XML рядом со сборкой. При отсутствии или повреждении файла каталог остаётся пустым.</summary>
    public static XmlDocSummaryReader ForAssembly(Assembly assembly)
    {
        var reader = new XmlDocSummaryReader();
        if (assembly.IsDynamic) return reader;

        var directory = Path.GetDirectoryName(assembly.Location);
        var path = Path.Combine(directory ?? AppContext.BaseDirectory, assembly.GetName().Name + ".xml");
        try
        {
            reader.Load(XDocument.Load(path));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or XmlException)
        {
            // Описания необязательны для запуска и синхронизации каталога.
        }

        return reader;
    }

    /// <summary>Возвращает описание объявления типа.</summary>
    public string? GetTypeSummary(Type type)
    {
        var definition = type.IsConstructedGenericType ? type.GetGenericTypeDefinition() : type;
        return _summaries.GetValueOrDefault($"T:{GetDeclarationName(definition)}");
    }

    /// <summary>Возвращает описание конкретной перегрузки метода.</summary>
    public string? GetMethodSummary(MethodInfo method) => _summaries.GetValueOrDefault(GetMethodId(method));

    /// <summary>Возвращает описание параметра конкретной перегрузки метода.</summary>
    public string? GetParameterDescription(MethodInfo method, string parameter) =>
        _parameters.GetValueOrDefault((GetMethodId(method), parameter));

    private void Load(XDocument doc)
    {
        foreach (var member in doc.Descendants("member"))
        {
            var id = member.Attribute("name")?.Value;
            if (string.IsNullOrWhiteSpace(id)) continue;

            var summary = member.Element("summary");
            if (summary is not null)
            {
                var text = Normalize(summary);
                if (text.Length > 0) _summaries[id] = text;
            }

            foreach (var parameter in member.Elements("param"))
            {
                var name = parameter.Attribute("name")?.Value;
                if (string.IsNullOrWhiteSpace(name)) continue;

                var text = Normalize(parameter);
                if (text.Length > 0) _parameters[(id, name)] = text;
            }
        }
    }

    private static string GetMethodId(MethodInfo method)
    {
        if (method.DeclaringType is { IsConstructedGenericType: true } constructed)
            method = (MethodInfo)constructed.GetGenericTypeDefinition().GetMemberWithSameMetadataDefinitionAs(method);
        if (method.IsGenericMethod && !method.IsGenericMethodDefinition)
            method = method.GetGenericMethodDefinition();

        var name = method.Name.Replace('.', '#');
        if (method.IsGenericMethodDefinition)
            name += "``" + method.GetGenericArguments().Length;

        var parameters = method.GetParameters();
        if (parameters.Length > 0)
            name += "(" + string.Join(",", parameters.Select(parameter => GetParameterTypeName(parameter.ParameterType))) + ")";
        if (method.Name is "op_Implicit" or "op_Explicit" or "op_CheckedExplicit")
            name += "~" + GetParameterTypeName(method.ReturnType);

        return $"M:{GetDeclarationName(method.DeclaringType!)}.{name}";
    }

    private static string GetDeclarationName(Type type) => (type.FullName ?? type.Name).Replace('+', '.');

    private static string GetParameterTypeName(Type type)
    {
        if (type.IsGenericParameter)
        {
            var marker = type.DeclaringMethod is null ? "`" : "``";
            return marker + type.GenericParameterPosition;
        }

        if (type.HasElementType)
        {
            var element = GetParameterTypeName(type.GetElementType()!);
            if (type.IsByRef) return element + "@";
            if (type.IsPointer) return element + "*";
            if (type.IsSZArray) return element + "[]";
            return element + "[" + string.Join(",", Enumerable.Repeat("0:", type.GetArrayRank())) + "]";
        }

        if (!type.IsGenericType) return GetDeclarationName(type);

        var arguments = type.GetGenericArguments();
        return GetGenericTypeName(type, arguments);
    }

    private static string GetGenericTypeName(Type type, Type[] arguments)
    {
        var declaring = type.DeclaringType;
        var prefix = declaring is null
            ? (string.IsNullOrEmpty(type.Namespace) ? "" : type.Namespace + ".")
            : GetGenericTypeName(declaring, arguments) + ".";
        var arity = type.Name.IndexOf('`');
        if (arity < 0) return prefix + type.Name;

        var offset = declaring?.GetGenericArguments().Length ?? 0;
        var count = type.GetGenericArguments().Length - offset;
        var names = arguments.Skip(offset).Take(count).Select(GetParameterTypeName);
        return prefix + type.Name[..arity] + "{" + string.Join(",", names) + "}";
    }

    private static string Normalize(XElement element) =>
        string.Join(" ", element.Value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
}
