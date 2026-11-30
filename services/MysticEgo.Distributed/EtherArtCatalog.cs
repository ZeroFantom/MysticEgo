using System.Text.Json;

namespace MysticEgo.Distributed;

/// <summary>Стабильные идентификаторы стикеров и портретов, поставляемых вместе с MysticEgo.</summary>
public static class EtherArtCatalog
{
    private static readonly IReadOnlyDictionary<Guid, StickerEntry> Stickers;
    private static readonly HashSet<string> PortraitPaths;

    static EtherArtCatalog()
    {
        using var stream = typeof(EtherArtCatalog).Assembly.GetManifestResourceStream("MysticEgo.EtherArt.Catalog.json")
            ?? throw new InvalidOperationException("Каталог «Грани эфира» отсутствует в сборке.");
        var catalog = JsonSerializer.Deserialize<Catalog>(stream, JsonSerializerOptions.Web)
            ?? throw new InvalidOperationException("Каталог «Грани эфира» пуст.");
        Stickers = catalog.Stickers.ToDictionary(sticker => sticker.Id);
        PortraitPaths = catalog.Portraits.Select(portrait => "/assets/" + portrait.File).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Возвращает встроенный стикер по его постоянному идентификатору.</summary>
    public static StickerEntry? FindSticker(Guid id) => Stickers.GetValueOrDefault(id);

    /// <summary>Проверяет точный путь к встроенному портрету профиля.</summary>
    public static bool IsPortraitPath(string? path) => path is not null && PortraitPaths.Contains(path);

    /// <summary>Описывает ресурс стикера внутри сборки Orchestra.</summary>
    public sealed record StickerEntry(Guid Id, string File);

    private sealed record Catalog(StickerEntry[] Stickers, PortraitEntry[] Portraits);
    private sealed record PortraitEntry(string File);
}
