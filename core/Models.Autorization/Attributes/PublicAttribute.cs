namespace Models.Autorization.Attributes;

/// <summary>Декларативная отметка публичного инструмента.</summary>
/// <remarks>Для анонимного HTTP-доступа используются метаданные авторизации ASP.NET Core.</remarks>
[AttributeUsage(AttributeTargets.Method, Inherited = false, AllowMultiple = false)]
public sealed class PublicAttribute : Attribute { }
