namespace Models.Commands;

/// <summary>
/// Объявляет метаданные HTTP-операции для каталога ИИ-инструментов.
/// </summary>
/// <remarks>JWT, права и согласие проверяет обработчик операции.</remarks>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class, AllowMultiple = false)]
public sealed class ApiCapabilityAttribute : Attribute
{
    /// <summary>Задаёт идентификатор, описание, область и требуемое право операции.</summary>
    public ApiCapabilityAttribute(string id, string description, string scope, string permission = "")
    {
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(scope))
            throw new ArgumentException("Идентификатор и область команды обязательны.");
        Id = id;
        Description = description;
        Scope = scope;
        Permission = permission;
    }
    /// <summary>Стабильный идентификатор операции в каталоге.</summary>
    public string Id { get; }
    /// <summary>Описание назначения и результата операции.</summary>
    public string Description { get; }
    /// <summary>Область, в которой доступна операция.</summary>
    public string Scope { get; }
    /// <summary>Код права, если операция требует отдельного разрешения.</summary>
    public string Permission { get; }
    /// <summary>Признак запроса подтверждения в клиенте.</summary>
    public bool RequiresConfirmation { get; set; }
}
