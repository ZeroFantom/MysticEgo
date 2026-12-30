# Карта MysticEgo

Эта страница обновляется командой `python3 scripts/project-map.py`. CI проверяет её при изменениях кода.

## Топология

```mermaid
flowchart TD
  Web["Веб-панели и клиенты"] --> Auth["Auth"]
  Web --> Orchestra["Orchestra"]
  Orchestra --> Global["Global · организация"]
  Global --> Local["Local · площадка"]
  Local --> Agent["Agent · станция"]
  Web --> Audit["Audit · личное пространство"]
  Orchestra --> Capacity["Capacity · телеметрия"]
```

Макро показывает зарегистрированные узлы и связи. Микро показывает состояние служб и потоки данных. Обе схемы строятся по текущим данным выбранного экземпляра Orchestra. Эта карта описывает исходный код репозитория. [Документация двух графов](control-graphs.md)

## Реестр компонентов

| Слой | Файл |
| --- | --- |
| API | [Api.Auth](../core/Api.Auth/Api.Auth.csproj) |
| API | [Api.Agent](../services/Api.Agent/Api.Agent.csproj) |
| API | [Api.AuditOrchestra](../services/Api.AuditOrchestra/Api.AuditOrchestra.csproj) |
| API | [Api.Capacity](../services/Api.Capacity/Api.Capacity.csproj) |
| API | [Api.Global](../services/Api.Global/Api.Global.csproj) |
| API | [Api.Local](../services/Api.Local/Api.Local.csproj) |
| API | [Api.Orchestra](../services/Api.Orchestra/Api.Orchestra.csproj) |
| Веб-панель | [agent](../frontend/apps/agent/package.json) |
| Веб-панель | [audit](../frontend/apps/audit/package.json) |
| Веб-панель | [global](../frontend/apps/global/package.json) |
| Веб-панель | [local](../frontend/apps/local/package.json) |
| Веб-панель | [orchestra](../frontend/apps/orchestra/package.json) |
| Desktop | [control](../desktop/control/main.mjs) |
| Desktop | [local](../desktop/local/main.mjs) |
| Desktop | [station](../desktop/station/main.mjs) |
| Desktop | [desktop](../tools/MysticEgo.CloudDesk/desktop/main.cjs) |
| Android | [app](../mobile/android/app/build.gradle.kts) |
| Telegram Mini App | [telegram-mini](../frontend/telegram-mini/main.tsx) |

## Обновления

```mermaid
flowchart TD
  Release["Опубликованный GitHub Release"] --> Feed["Публичная версия Orchestra"]
  Feed --> Web["Веб-панели"]
  Feed --> Desk["Desktop: сигнал проверки"]
  Release --> Verify["Проверка артефакта и SHA-256"]
  Desk --> Verify
  Verify --> Server["Обслуживание серверных узлов"]
  Verify --> Client["Установка Desktop или Android"]
```

## MCP по HTTP

Маршруты ниже собраны из атрибутов контроллеров. Область действий определяется разрешениями конкретного инструмента и текущей сессии. [Обзор локальных ограничений](mcp-local-exposure-review.md)

| Маршрут | Реализация |
| --- | --- |
| `/api/auth/device-actions/mcp` | [DeviceActionsController.cs](../core/Api.Auth/Controllers/DeviceActionsController.cs) |
| `/api/auth/mobile-agent/mcp` | [MobileAgentController.cs](../core/Api.Auth/Controllers/MobileAgentController.cs) |
| `/api/v1/interface-control/mcp` | [InterfaceAutomation.cs](../services/MysticEgo.Distributed/InterfaceAutomation.cs) |
| `/api/v1/managed/agents/{id:guid}/mcp` | [ManagedAgentStatusController.cs](../services/Api.Orchestra/Controllers/ManagedAgentStatusController.cs) |
| `/api/v1/managed/development-workspace/mcp` | [WorkspaceMcpController.cs](../services/Api.Orchestra/Development/WorkspaceMcpController.cs) |
| `/api/v1/managed/panel-assistant/mcp` | [PanelAssistant.cs](../services/Api.Orchestra/PanelAssistant.cs) |
| `/api/v1/managed/ui-automation/mcp` | [UiAutomationBridge.cs](../services/MysticEgo.Distributed/UiAutomationBridge.cs) |
| `/api/v1/mobile-pc/mcp` | [MobilePcController.cs](../services/MysticEgo.Distributed/MobilePcController.cs) |
| `/api/v1/orchestra/capacity/mcp` | [CapacityMcpController.cs](../services/Api.Orchestra/CapacityMcpController.cs) |
| `/mcp` | [DiagnosticMcp.cs](../services/MysticEgo.Distributed/DiagnosticMcp.cs) |

Локальный транспорт Desktop реализован в [interface-mcp.cjs](../desktop/interface-mcp.cjs). Видимая навигация раскрывает только группу с целевой ссылкой при действующем согласии.
