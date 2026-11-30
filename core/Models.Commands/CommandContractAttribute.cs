namespace Models.Commands;

/// <summary>Фиксирует стабильный идентификатор команды и версию её контракта.</summary>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
public sealed class CommandContractAttribute : Attribute
{
    /// <summary>Задаёт нормализуемый идентификатор и положительную версию.</summary>
    public CommandContractAttribute(string id, int version = 1)
    {
        if (version < 1) throw new ArgumentOutOfRangeException(nameof(version));
        Id = CommandId.FromName(id).Value;
        Version = version;
    }
    /// <summary>Нормализованный идентификатор команды.</summary>
    public string Id { get; }
    /// <summary>Версия контракта команды.</summary>
    public int Version { get; }
}
