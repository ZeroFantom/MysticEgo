using Models.Autorization.Contracts.Responses;

namespace Models.Autorization.Discovery;

/// <summary>Синхронизирует каталог прав и инструментов Auth с маршрутизацией MVC.</summary>
public interface IToolDiscoveryService
{
    /// <summary>Обновляет метаданные и возвращает число изменений в каталоге.</summary>
    Task<DiscoverySyncResult> SyncAsync(CancellationToken ct = default);
}