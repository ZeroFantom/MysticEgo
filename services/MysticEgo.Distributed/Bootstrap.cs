using Microsoft.Extensions.DependencyInjection.Extensions;
using Models.Autorization.Security;
using Models.Commands.Mcp;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Models.Commands.SignalR.Hub;
namespace MysticEgo.Distributed;
public static class Bootstrap
{
    public static NodeOptions ConfigureNode(WebApplicationBuilder builder,NodeKind kind)
    {
        var opt=new NodeOptions();builder.Configuration.GetSection("Node").Bind(opt);opt.Kind=kind;
        NodeSecurity.Validate(opt);
        builder.Services.AddSingleton(opt);
        builder.Services.AddSingleton<NodeState>();
        builder.Services.AddSingleton<ServerTelemetry>();
        builder.Services.AddHostedService(sp=>sp.GetRequiredService<ServerTelemetry>());
        if(kind!=NodeKind.Orchestra)builder.Services.AddHostedService<CapacityPublisher>();
        builder.Services.AddNodeApiServices();
        builder.Services.TryAddSingleton<Models.Commands.Scanner.ICapabilityScanner, Models.Commands.Scanner.CapabilityScanner>();
        builder.Services.AddSingleton<CommandCatalog>();
        builder.Services.AddSingleton<ApiMethodCatalog>();
        builder.Services.AddCommandMcpServer();
        if(builder.Configuration.GetValue<bool>("UiAutomation:RequireAuthBinding")&&
            !builder.Configuration.GetValue<bool>("Node:RequireLiveAccountSession"))
            throw new InvalidOperationException("Auth-bound UI requires live account validation.");
        builder.Services.AddUiAutomationBridge();
        builder.Services.AddSingleton<AvatarHandoffQueue>();
        builder.Services.AddLocalAssistant();
        builder.Services.AddScoped<DiagnosticMcpService>();
        builder.Services.AddSingleton<InterfaceAutomation>();
        builder.Services.AddEther();
        builder.Services.AddSetup();
        builder.Services.AddControllers().AddApplicationPart(typeof(NodeController).Assembly);
        builder.Services.AddHttpClient();
        builder.Services.AddHttpClient("mysticego-browser-mfa-pilot",c=>{c.Timeout=TimeSpan.FromSeconds(15);c.MaxResponseContentBufferSize=65536;})
            .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
        var liveAccounts=builder.Configuration.GetValue<bool>("Node:RequireLiveAccountSession");
        if(liveAccounts)_=LiveAccountSession.Endpoint(opt.AuthUrl);
        if(liveAccounts || kind==NodeKind.Orchestra)
        {
            builder.Services.AddHttpClient("mysticego-live-session",client=>client.Timeout=TimeSpan.FromSeconds(3))
                .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
        }
        if(builder.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation"))
        {
            _=LiveAccountSession.Endpoint(opt.AuthUrl);
            builder.Services.AddHttpClient(LiveDeviceBoundary.ClientName,client=>client.Timeout=TimeSpan.FromSeconds(3))
                .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseProxy=false});
        }
        builder.Services.AddHttpClient("mysticego-logged-api", client => client.Timeout = TimeSpan.FromSeconds(140))
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false });
        builder.Services.AddOptionalServices();
        IdentityTokenSource.Register(builder.Services);
        if(opt.RequireExecutionAuthority||opt.RequireFreshPeerAdmission)_=IdentityTokenSource.Endpoint(opt);
        if(builder.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation")&&
            kind is NodeKind.Global or NodeKind.Local &&
            (!opt.Managed||!builder.Configuration.GetValue<bool>("Node:UseScopedPeerAdmission")))
            throw new InvalidOperationException("Live device validation on managed peer hosts requires scoped connection admission.");
        if(opt.RequireFreshPeerAdmission&&(!opt.Managed||!builder.Configuration.GetValue<bool>("Node:UseScopedPeerAdmission")))
            throw new InvalidOperationException("Fresh peer admission requires managed scoped peer mode.");
        ScopedPeerAdmissionClient.Register(builder.Services,builder.Configuration);
        if(builder.Configuration.GetValue<bool>("Node:UseScopedPeerAdmission"))
            builder.Services.AddSingleton<IExecutionAdmission,ScopedExecutionAdmission>();
        builder.Services.AddSingleton<PeerAdmission>();
        var signalr=builder.Services.AddSignalR().AddJsonProtocol(p=>p.PayloadSerializerOptions=Models.Commands.SignalR.ContractsJsonOptions.Create());
        if(builder.Configuration.GetValue<bool>("Node:UseScopedPeerAdmission"))
        {
            builder.Services.AddSingleton<ScopedPeerHubFilter>();
            signalr.AddHubOptions<ClusterAgentHub>(o=>o.AddFilter<ScopedPeerHubFilter>());
        }
        
        if(opt.RequireExecutionAuthority)
        {
            _=LiveAccountSession.Endpoint(opt.AuthUrl);
            if(!opt.Managed)throw new InvalidOperationException("Execution authority requires managed identity.");
            if(kind==NodeKind.Agent)
            {
                if(!opt.RequireDurableExecutionLedger||!string.IsNullOrEmpty(opt.ExecutionAuthorityConnectionFile))
                    throw new InvalidOperationException("Agent execution authority requires local ledger and no database credentials.");
                // The Orchestra direct execution route is not yet a strict issuer.
                // Strict agents use only explicitly configured Global/Local HTTPS hubs.
                foreach(var url in new[]{opt.LocalUrl,opt.GlobalUrl}.Where(x=>!string.IsNullOrWhiteSpace(x)))
                    _=LiveAccountSession.Endpoint(url!);
                if(string.IsNullOrWhiteSpace(opt.LocalUrl)&&string.IsNullOrWhiteSpace(opt.GlobalUrl))
                    throw new InvalidOperationException("Execution authority requires a managed HTTPS parent.");
            }
            else if(kind is NodeKind.Global or NodeKind.Local)
            {
                if(!opt.RequireFreshPeerAdmission||!builder.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation")||
                    !builder.Configuration.GetValue<bool>("Node:RequireLiveAccountSession")||
                    string.IsNullOrWhiteSpace(opt.ExecutionAuthorityConnectionFile))
                    throw new InvalidOperationException("Execution authority host requires strict live account/device/peer admission and independent connection file.");
                builder.Services.AddSingleton(sp=>new ExecutionAuthorityHost(opt.ExecutionAuthorityConnectionFile!));
                builder.Services.AddSingleton<IExecutionDispatchGate>(sp=>sp.GetRequiredService<ExecutionAuthorityHost>());
                builder.Services.AddSingleton<IExecutionConsumeStore>(sp=>sp.GetRequiredService<ExecutionAuthorityHost>());
            }
            else throw new InvalidOperationException("Execution authority is only supported on managed Agent/Global/Local hosts.");
        }
        builder.Services.AddCommandServerCore().AddExecutionDispatcherFor<ClusterAgentHub>();
        builder.Services.AddTrafficProtection(builder.Configuration);
        NodeSecurity.AddSecurity(builder,opt);
        NodeJwtTrust.Configure(builder.Services,builder.Configuration);
        builder.Services.AddCors(cors=>cors.AddPolicy("ui",p=>
        {
            var origins=builder.Configuration.GetSection("AllowedOrigins").Get<string[]>()??Array.Empty<string>();
            if(origins.Length>0)p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod();
        }));
        return opt;
    }
    public static void UseNode(this WebApplication app,bool hub=true)
    {
        var vision=app.Configuration["Vision:AssetDirectory"];
        if(!string.IsNullOrWhiteSpace(vision) && Directory.Exists(vision))
        {
            var types=new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
            types.Mappings[".task"]="application/octet-stream";
            app.UseStaticFiles(new StaticFileOptions{RequestPath="/vision",FileProvider=new Microsoft.Extensions.FileProviders.PhysicalFileProvider(vision),ContentTypeProvider=types});
        }
        if (app.Configuration["Avatar:BundledDirectory"] is { } bundle && Directory.Exists(bundle))
        {
            var types = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
            types.Mappings[".vrm"] = "model/gltf-binary";
            app.UseStaticFiles(new StaticFileOptions { RequestPath = "/bundled", FileProvider =
                new Microsoft.Extensions.FileProviders.PhysicalFileProvider(bundle), ContentTypeProvider = types });
        }
        app.UseRouting();
        app.UseCors("ui");app.UseRateLimiter();app.UseAuthentication();
        var node = app.Services.GetRequiredService<NodeOptions>();
        if(app.Configuration.GetValue<bool>("Node:RequireLiveAccountSession"))
        {
            var endpoint=LiveAccountSession.Endpoint(node.AuthUrl);
            app.UseLiveAccountBoundary(endpoint);
        }
        else if(node.Kind==NodeKind.Orchestra)
            app.UseLiveAccountBoundary(LiveAccountSession.TrustedEndpoint(node.AuthUrl),personalConversationOnly:true);
        app.UseAuthorization();
        if(app.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation"))
            app.UseLiveDeviceBoundary(node.AuthUrl);
        // Validate the selected database before reporting service readiness.
        _ = app.Services.GetRequiredService<NodeState>();
        app.UseCentralConnection(node);
        app.MapAuthGateway(node);
        app.MapBrowserSessions(node);
        app.MapGet("/api/v1/public/runtime", () => new { authUrl = node.BrowserAuthUrl ?? node.AuthUrl, nodeId = node.NodeId })
            .AllowAnonymous();
        if(hub)app.MapHub<ClusterAgentHub>("/hub/agents",options=>
        {
            // Existing device connections cannot survive token expiry in scoped mode.
            options.CloseOnAuthenticationExpiration=app.Configuration.GetValue<bool>("Node:UseScopedPeerAdmission")||
                app.Configuration.GetValue<bool>("Node:RequireLiveDeviceValidation");
        }).RequireAuthorization("device-agent");
    }
}
