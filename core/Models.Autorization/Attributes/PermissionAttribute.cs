namespace Models.Autorization.Attributes;

/// <summary>Хранит дополнительные декларативные метаданные права контроллера.</summary>
/// <remarks>При обнаружении прав Auth код по умолчанию строится по имени контроллера.</remarks>
[AttributeUsage(AttributeTargets.Class, Inherited = false, AllowMultiple = false)]
public sealed class PermissionAttribute : Attribute
{
    /// <summary>Создаёт метаданные без явного кода права.</summary>
    public PermissionAttribute() { }

    /// <summary>Создаёт метаданные с заданным кодом права.</summary>
    public PermissionAttribute(string code)
    {
        if (!string.IsNullOrWhiteSpace(code)) Code = code;
    }

    /// <summary>Явный код права, если он указан.</summary>
    public string? Code { get; }
    /// <summary>Отображаемое имя права.</summary>
    public string? DisplayName { get; init; }
    /// <summary>Группа права в каталоге.</summary>
    public string? Category { get; init; }
    /// <summary>Позиция права при сортировке.</summary>
    public int SortOrder { get; init; }
    /// <summary>Признак системного права для потребителя метаданных.</summary>
    public bool SystemOnly { get; init; }
}
