using System.Net;
using System.Net.Sockets;

internal static class AcceptanceLab
{
    internal static readonly string[] Roles=["auth","orchestra","global","local","agent","audit"];
    private static readonly HashSet<string> Flags=new(StringComparer.OrdinalIgnoreCase)
        {"lab","acceptance-lab","acceptance-check","root","port-offset","no-browser","no-lm","parent-stdin"};
    internal static void Validate(IReadOnlyDictionary<string,string> flags)
    {
        if(!flags.ContainsKey("lab")||flags.Keys.Any(k=>!Flags.Contains(k)))
            throw new ArgumentException("Acceptance lab requires --lab and permits no external targets, output override or installation flags.");
        if(flags.TryGetValue("port-offset",out var offset)&&(!int.TryParse(offset,out var value)||value is <1000 or >50000))
            throw new ArgumentException("Acceptance port offset must be 1000..50000.");
    }
    internal static bool Inherit(string key)=>key.Equals("PATH",StringComparison.OrdinalIgnoreCase)||
        new[]{"HOME","USERPROFILE","LOCALAPPDATA","APPDATA","SYSTEMROOT","WINDIR","TEMP","TMP","TMPDIR","LANG","LC_ALL",
            "DOTNET_ROOT","DOTNET_ROOT_X64","DOTNET_ROOT_ARM64","COMSPEC","PATHEXT"}.Contains(key,StringComparer.OrdinalIgnoreCase);
    internal static void CheckPorts(IEnumerable<int> ports)
    {
        var held=new List<TcpListener>();
        try
        {
            foreach(var port in ports)
            {
                var socket=new TcpListener(IPAddress.Loopback,port);
                held.Add(socket);socket.Start();
            }
        }
        catch(SocketException){throw new IOException("Acceptance lab port collision; no services were started.");}
        finally{foreach(var socket in held)socket.Stop();}
    }
}
