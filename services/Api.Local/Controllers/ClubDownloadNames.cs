using System.Text.Json.Serialization;

namespace MysticEgo.Api.Local.Controllers;

/// <summary>Подсказки для локальной проверки имён в AgentDesktop. Содержат только буквальные названия.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ClubDownloadNames(string[] Cs2, string[] Dota2)
{
    internal bool Valid => ValidList(Cs2) && ValidList(Dota2);

    private static bool ValidList(string[]? names)
    {
        if (names is null || names.Length > 32) return false;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "setup", "update", "installer", "steam", "client", "loader", "windows", "launcher", "dota", "dota2", "game"
        };
        static bool Letter(char c) => char.IsAsciiLetter(c) || c is >= 'А' and <= 'я' or 'Ё' or 'ё';
        static bool Plain(char c) => Letter(c) || char.IsAsciiDigit(c);
        foreach (var name in names)
        {
            if (name is not { Length: >= 4 and <= 48 } || !Plain(name[0]) || !Plain(name[^1]) ||
                !name.Any(Letter) || name.Any(c => !Plain(c) && c is not (' ' or '-' or '_'))) return false;
            var compact = new string(name.Where(Plain).ToArray());
            if (compact.Length < 4 || !seen.Add(compact)) return false;
        }
        return true;
    }
}
