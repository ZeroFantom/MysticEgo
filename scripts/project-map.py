"""Render the repository map from tracked application and service entry points."""
import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "docs/project-map.md"


def entries(pattern):
    return sorted(path.relative_to(ROOT).as_posix() for path in ROOT.glob(pattern))


def map_markdown():
    services = sorted(entries("services/Api.*/*.csproj") + entries("core/Api.*/*.csproj"))
    web = entries("frontend/apps/*/package.json")
    desktops = sorted(entries("desktop/*/main.mjs") + entries("tools/MysticEgo.CloudDesk/desktop/main.cjs"))
    mcp = []
    for pattern in ("services/**/*.cs", "core/Api.Auth/**/*.cs"):
        for file in entries(pattern):
            if "/obj/" in file or "/bin/" in file:
                continue
            source = (ROOT / file).read_text(encoding="utf-8-sig")
            prefixes = re.findall(r'\bRoute\("([^"]+)"\)', source)
            for route in re.findall(r'\b(?:Route|HttpPost)\("([^"]*mcp[^"]*)"\)', source, re.IGNORECASE):
                if route == "mcp" and len(prefixes) == 1 and prefixes[0] != "mcp":
                    route = prefixes[0] + "/mcp"
                mcp.append(("/" + route.lstrip("/"), file))

    lines = [
        "# Карта MysticEgo", "",
        "Эта страница обновляется командой `python3 scripts/project-map.py`. CI проверяет её при изменениях кода.",
        "", "## Топология", "", "```mermaid", "flowchart TD",
        '  Web["Веб-панели и клиенты"] --> Auth["Auth"]',
        '  Web --> Orchestra["Orchestra"]',
        '  Orchestra --> Global["Global · организация"]',
        '  Global --> Local["Local · площадка"]',
        '  Local --> Agent["Agent · станция"]',
        '  Web --> Audit["Audit · личное пространство"]',
        '  Orchestra --> Capacity["Capacity · телеметрия"]', "```", "",
        "Макро показывает зарегистрированные узлы и связи. Микро показывает состояние служб и потоки данных. "
        "Обе схемы строятся по текущим данным выбранного экземпляра Orchestra. "
        "Эта карта описывает исходный код репозитория. [Документация двух графов](control-graphs.md)", "",
        "## Реестр компонентов", "", "| Слой | Файл |", "| --- | --- |",
    ]
    for label, files in (("API", services), ("Веб-панель", web), ("Desktop", desktops),
                         ("Android", entries("mobile/android/app/build.gradle.kts")),
                         ("Telegram Mini App", entries("frontend/telegram-mini/main.tsx"))):
        lines.extend(f"| {label} | [{Path(file).parent.name}](../{file}) |" for file in files)
    lines += ["", "## Обновления", "", "```mermaid", "flowchart TD",
              '  Release["Опубликованный GitHub Release"] --> Feed["Публичная версия Orchestra"]',
              '  Feed --> Web["Веб-панели"]',
              '  Feed --> Desk["Desktop: сигнал проверки"]',
              '  Release --> Verify["Проверка артефакта и SHA-256"]',
              '  Desk --> Verify',
              '  Verify --> Server["Обслуживание серверных узлов"]',
              '  Verify --> Client["Установка Desktop или Android"]', "```", "",
              "## MCP по HTTP", "",
              "Маршруты ниже собраны из атрибутов контроллеров. Область действий определяется "
              "разрешениями конкретного инструмента и текущей сессии. "
              "[Обзор локальных ограничений](mcp-local-exposure-review.md)", "",
              "| Маршрут | Реализация |", "| --- | --- |"]
    for route, file in sorted(set(mcp)):
        lines.append(f"| `{route}` | [{Path(file).name}](../{file}) |")
    lines += ["", "Локальный транспорт Desktop реализован в [interface-mcp.cjs](../desktop/interface-mcp.cjs). "
              "Видимая навигация раскрывает только группу с целевой ссылкой при действующем согласии.", ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args()
    rendered = map_markdown()
    if options.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != rendered:
            parser.exit(1, "Карта устарела. Выполните python3 scripts/project-map.py.\n")
    else:
        OUTPUT.write_text(rendered, encoding="utf-8")


if __name__ == "__main__":
    main()
