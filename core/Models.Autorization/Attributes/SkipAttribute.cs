namespace Models.Autorization.Attributes;

/// <summary>Исключает контроллер и его действия из каталога прав и инструментов Auth.</summary>
/// <remarks>Требования к доступу HTTP-маршрутов задаются политиками контроллера.</remarks>
[AttributeUsage(AttributeTargets.Class, Inherited = false, AllowMultiple = false)]
public sealed class SkipPermissionAttribute : Attribute { }

/// <summary>Декларативная отметка класса, который следует исключить из каталога ролей.</summary>
[AttributeUsage(AttributeTargets.Class, Inherited = false, AllowMultiple = false)]
public sealed class SkipRoleAttribute : Attribute { }
