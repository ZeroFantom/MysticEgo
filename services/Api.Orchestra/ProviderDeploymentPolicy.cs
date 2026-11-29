using System.Net;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using MysticEgo.Distributed;

namespace MysticEgo.Api.Orchestra;

// Additional providers must implement equivalent identity, ownership and address checks before use.
public sealed record ProviderDeploymentTarget(string Provider,int ServerId,string Host,string User,int Port,string Os);
public sealed class ProviderDeploymentPolicy(IConfiguration config,TimewebApiClient timeweb)
{
    public async Task<ProviderDeploymentTarget> Resolve(ManagedNode node,CancellationToken ct)
    {
        if(node.Kind!="global"||!node.Enabled)throw new NodeApiException(403,"Развёртывание разрешено только для активного Global.");
        var binding=config.GetSection("Timeweb:Globals:"+node.Id.ToString("D"));
        if(!int.TryParse(binding["ServerId"],out var server)||server<=0||
           !int.TryParse(config["Timeweb:OrchestraServerId"],out var orchestra)||orchestra<=0||server==orchestra||
           !IPAddress.TryParse(binding["Ipv4"],out var ip)||ip.AddressFamily!=AddressFamily.InterNetwork||
           string.IsNullOrWhiteSpace(config["Timeweb:Token"]))
            throw new NodeApiException(409,"Привяжите Global к доступному VPS Timeweb в серверной конфигурации.");
        var user=binding["SshUser"]??"root";
        var port=binding.GetValue("SshPort",22);
        var os=binding["Os"]??"linux";
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        try
        {
            var details=await timeweb.Get($"servers/{server}",timeout.Token);
            var ips=await timeweb.Get($"servers/{server}/ips",timeout.Token);
            if(details?["server"] is not JsonObject item||TimewebApiClient.Value(item,"id")!=server.ToString()||
               TimewebApiClient.Value(item,"status")!="on"||ips?["server_ips"] is not JsonArray list||
               !list.OfType<JsonObject>().Any(x=>TimewebApiClient.Value(x,"type")=="ipv4"&&TimewebApiClient.Value(x,"ip")==ip.ToString()))
                throw new NodeApiException(409,"VPS недоступен или адрес не подтверждён Timeweb.");
            if(!Uri.TryCreate(node.PublicUrl,UriKind.Absolute,out var url)||
               !(await Dns.GetHostAddressesAsync(url.Host,timeout.Token)).Contains(ip))
                throw new NodeApiException(409,"Адрес Global не соответствует подтверждённому VPS.");
            return new("timeweb",server,ip.ToString(),user,port,os);
        }
        catch(HttpRequestException){throw new NodeApiException(502,"Не удалось подтвердить VPS через Timeweb.");}
        catch(SocketException){throw new NodeApiException(409,"DNS Global не подтверждён.");}
        catch(OperationCanceledException) when(!ct.IsCancellationRequested){throw new NodeApiException(504,"Истекло время проверки VPS.");}
    }
    public async Task Require(ManagedNode node,SshTarget target,CancellationToken ct)
    {
        var verified=await Resolve(node,ct);
        if(target.Host!=verified.Host||target.User!=verified.User||target.Port!=verified.Port||target.Os!=verified.Os)
            throw new NodeApiException(403,"SSH-цель должна точно соответствовать проверенному VPS провайдера.");
    }
}
