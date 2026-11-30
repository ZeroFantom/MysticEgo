namespace Models.Autorization.Attributes;

/// <summary>Хранит дополнительные декларативные метаданные действия контроллера.</summary>
/// <remarks>Для исключения из Auth discovery применяется <c>SkipTool</c>.</remarks>
[AttributeUsage(AttributeTargets.Method, Inherited = false, AllowMultiple = false)]
public sealed class ToolAttribute : Attribute
{
    /// <summary>Создаёт метаданные без явного кода инструмента.</summary>
    public ToolAttribute() { }

    /// <summary>Создаёт метаданные с заданным кодом инструмента.</summary>
    public ToolAttribute(string code)
    {
        if (!string.IsNullOrWhiteSpace(code)) Code = code;
    }

    /// <summary>Явный код инструмента, если он указан.</summary>
    public string? Code { get; }
    /// <summary>Отображаемое имя инструмента.</summary>
    public string? DisplayName { get; init; }
    /// <summary>Признак публичности для потребителя метаданных.</summary>
    public bool Public { get; init; }
    /// <summary>Просьба пропустить действие для потребителя метаданных.</summary>
    public bool Skip { get; init; }
}
